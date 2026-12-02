#define _GNU_SOURCE
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <linux/openat2.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <unistd.h>

#define ROOT_FD 3
#define TARGET_FD 4
#define STAGE ".reset-wipe"
#define CAPTURE "entry"
#define SOURCE "source"
#define MAX_DEPTH 64
#define MAX_NODES 100000
#define MAX_PROTECTED 32

enum { REJECTED = 2, RECOVERY = 3 };

struct node {
    char *name;
    struct stat stat;
    struct node **children;
    size_t count;
    size_t capacity;
};

static struct stat protected[MAX_PROTECTED];
static size_t protected_count;
static size_t node_count;

static int open_beneath(int dir, const char *name, int flags)
{
    struct open_how how = {
        .flags = flags | O_CLOEXEC,
        .resolve = RESOLVE_BENEATH | RESOLVE_NO_SYMLINKS | RESOLVE_NO_XDEV,
    };
    return (int)syscall(SYS_openat2, dir, name, &how, sizeof(how));
}

static bool same_inode(const struct stat *a, const struct stat *b)
{
    return a->st_dev == b->st_dev && a->st_ino == b->st_ino
        && (a->st_mode & S_IFMT) == (b->st_mode & S_IFMT);
}

static bool trusted(const struct stat *st)
{
    if (st->st_uid != geteuid() || (st->st_mode & 0022)
        || !(S_ISDIR(st->st_mode) || (S_ISREG(st->st_mode) && st->st_nlink == 1))) {
        return false;
    }
    for (size_t i = 0; i < protected_count; ++i) {
        if (same_inode(st, &protected[i])) return false;
    }
    return true;
}

static bool trusted_dir(int fd)
{
    struct stat st;
    return fd >= 0 && fstat(fd, &st) == 0 && S_ISDIR(st.st_mode) && trusted(&st);
}

static bool reserved_name(const char *name, size_t length)
{
    const char *reserved[] = { STAGE, ".reset-journal.json", ".reset-journal.lock" };
    for (size_t i = 0; i < sizeof(reserved) / sizeof(*reserved); ++i) {
        if (strlen(reserved[i]) == length && strncmp(name, reserved[i], length) == 0) return true;
    }
    return false;
}

static bool valid_relative(const char *name)
{
    if (strlen(name) >= PATH_MAX) return false;
    for (const char *start = name;;) {
        const char *end = strchr(start, '/');
        size_t len = end ? (size_t)(end - start) : strlen(start);
        if (len == 0 || len > NAME_MAX || (len == 1 && start[0] == '.')
            || (len == 2 && strncmp(start, "..", len) == 0)
            || reserved_name(start, len)) return false;
        for (size_t i = 0; i < len; ++i) {
            if ((unsigned char)start[i] < 32 || start[i] == 127) return false;
        }
        if (!end) return true;
        start = end + 1;
    }
}

/* Verify ownership and permissions on every directory from the authorized root. */
static int open_parent(const char *relative)
{
    int fd = open_beneath(ROOT_FD, ".", O_RDONLY | O_DIRECTORY);
    char components[PATH_MAX];
    strcpy(components, relative);
    char *save;
    for (char *part = strtok_r(components, "/", &save); fd >= 0 && part;
         part = strtok_r(NULL, "/", &save)) {
        if (strcmp(part, ".") == 0) continue;
        int child = open_beneath(fd, part, O_RDONLY | O_DIRECTORY);
        close(fd);
        fd = child;
        if (!trusted_dir(fd)) {
            if (fd >= 0) close(fd);
            return -1;
        }
    }
    return fd;
}

static bool parent_is_current(const char *name, int parent)
{
    int current = open_parent(name);
    if (current < 0) return false;
    struct stat now, expected;
    bool matches = fstat(current, &now) == 0 && fstat(parent, &expected) == 0
        && same_inode(&now, &expected);
    close(current);
    return matches;
}

static void free_tree(struct node *node)
{
    if (!node) return;
    for (size_t i = 0; i < node->count; ++i) free_tree(node->children[i]);
    free(node->children);
    free(node->name);
    free(node);
}

static int compare_names(const void *a, const void *b)
{
    return strcmp((*(struct node *const *)a)->name, (*(struct node *const *)b)->name);
}

static struct node *inspect(int dir, const char *name, unsigned depth);

static bool inspect_children(int fd, struct node *node, unsigned depth)
{
    int readable = open_beneath(fd, ".", O_RDONLY | O_DIRECTORY);
    if (readable < 0) return false;
    DIR *entries = fdopendir(readable);
    if (!entries) {
        close(readable);
        return false;
    }
    bool ok = true;
    for (;;) {
        errno = 0;
        struct dirent *entry = readdir(entries);
        if (!entry) {
            ok = errno == 0;
            break;
        }
        if (!strcmp(entry->d_name, ".") || !strcmp(entry->d_name, "..")) continue;
        if (reserved_name(entry->d_name, strlen(entry->d_name))) { ok = false; break; }
        if (node->count == node->capacity) {
            size_t capacity = node->capacity ? node->capacity * 2 : 8;
            struct node **children = realloc(node->children, capacity * sizeof(*children));
            if (!children) { ok = false; break; }
            node->capacity = capacity;
            node->children = children;
        }
        struct node *child = inspect(fd, entry->d_name, depth + 1);
        if (!child) { ok = false; break; }
        node->children[node->count++] = child;
    }
    if (closedir(entries) != 0) ok = false;
    if (ok && node->count > 1) qsort(node->children, node->count, sizeof(*node->children), compare_names);
    return ok;
}

static struct node *inspect(int dir, const char *name, unsigned depth)
{
    if (depth > MAX_DEPTH || ++node_count > MAX_NODES) return NULL;
    int fd = open_beneath(dir, name, O_PATH);
    if (fd < 0) return NULL;
    struct node *node = calloc(1, sizeof(*node));
    bool ok = node && (node->name = strdup(name)) && fstat(fd, &node->stat) == 0
        && trusted(&node->stat)
        && (!S_ISDIR(node->stat.st_mode) || inspect_children(fd, node, depth));
    close(fd);
    if (ok) return node;
    free_tree(node);
    return NULL;
}

static bool same_snapshot(const struct node *a, const struct node *b, bool top)
{
    if (!same_inode(&a->stat, &b->stat) || a->count != b->count
        || a->stat.st_mtim.tv_sec != b->stat.st_mtim.tv_sec
        || a->stat.st_mtim.tv_nsec != b->stat.st_mtim.tv_nsec) return false;
    /* Capturing the top entry via rename changes its metadata timestamp. */
    if (!top && (strcmp(a->name, b->name)
        || a->stat.st_ctim.tv_sec != b->stat.st_ctim.tv_sec
        || a->stat.st_ctim.tv_nsec != b->stat.st_ctim.tv_nsec)) return false;
    for (size_t i = 0; i < a->count; ++i) {
        if (!same_snapshot(a->children[i], b->children[i], false)) return false;
    }
    return true;
}

static bool remove_captured(int dir, const char *name, const struct node *node)
{
    bool is_dir = S_ISDIR(node->stat.st_mode);
    int fd = open_beneath(dir, name, is_dir ? O_RDONLY | O_DIRECTORY : O_PATH);
    if (fd < 0) return false;
    struct stat st;
    bool ok = fstat(fd, &st) == 0 && same_inode(&st, &node->stat) && trusted(&st);
    if (ok && is_dir) {
        for (size_t i = 0; ok && i < node->count; ++i) {
            const struct node *child = node->children[i];
            ok = remove_captured(fd, child->name, child);
        }
        if (ok) ok = fsync(fd) == 0;
    }
    if (ok) ok = unlinkat(dir, name, is_dir ? AT_REMOVEDIR : 0) == 0;
    close(fd);
    return ok;
}

static bool record_source(int stage, const char *name)
{
    int fd = openat(stage, SOURCE, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0600);
    if (fd < 0) return false;
    size_t size = strlen(name);
    bool ok = write(fd, name, size) == (ssize_t)size && fsync(fd) == 0;
    if (close(fd) != 0) ok = false;
    return ok && fsync(stage) == 0 && fsync(ROOT_FD) == 0;
}

static bool name_is_absent(int parent, const char *name)
{
    struct stat ignored;
    return fstatat(parent, name, &ignored, AT_SYMLINK_NOFOLLOW) == -1 && errno == ENOENT;
}

static bool stage_is_current(int stage)
{
    struct stat held, named;
    return fstat(stage, &held) == 0 && fstatat(ROOT_FD, STAGE, &named, AT_SYMLINK_NOFOLLOW) == 0
        && same_inode(&held, &named);
}

static bool empty_stage(int stage)
{
    return stage_is_current(stage) && name_is_absent(stage, CAPTURE) && unlinkat(stage, SOURCE, 0) == 0
        && fsync(stage) == 0 && unlinkat(ROOT_FD, STAGE, AT_REMOVEDIR) == 0 && fsync(ROOT_FD) == 0;
}

static int wipe(int parent, const char *parent_name, const char *name, const char *relative,
                const struct node *planned)
{
    if (mkdirat(ROOT_FD, STAGE, 0700) != 0) return errno == EEXIST ? RECOVERY : REJECTED;
    int stage = open_beneath(ROOT_FD, STAGE, O_RDONLY | O_DIRECTORY);
    struct stat stage_stat;
    if (!trusted_dir(stage) || fstat(stage, &stage_stat) != 0 || (stage_stat.st_mode & 0077)
        || !record_source(stage, relative)) {
        if (stage >= 0) close(stage);
        return RECOVERY;
    }

    int result = RECOVERY;
    if (!stage_is_current(stage) || !parent_is_current(parent_name, parent)
        || renameat2(parent, name, stage, CAPTURE, RENAME_NOREPLACE) != 0) {
        if (empty_stage(stage)) result = REJECTED;
        close(stage);
        return result;
    }

    node_count = 0;
    struct node *captured = inspect(stage, CAPTURE, 0);
    if (!captured || !same_snapshot(planned, captured, true) || !parent_is_current(parent_name, parent)
        || !name_is_absent(parent, name)) {
        /* A replacement is never overwritten. Leave both entries for recovery if necessary. */
        if (parent_is_current(parent_name, parent)
            && renameat2(stage, CAPTURE, parent, name, RENAME_NOREPLACE) == 0
            && fsync(parent) == 0 && empty_stage(stage)) result = REJECTED;
    } else if (stage_is_current(stage) && fsync(parent) == 0 && fsync(stage) == 0
        && remove_captured(stage, CAPTURE, captured)
        && parent_is_current(parent_name, parent) && name_is_absent(parent, name)
        && empty_stage(stage)) {
        result = 0;
    }
    free_tree(captured);
    close(stage);
    return result;
}

static bool read_protected(int argc, char **argv)
{
    for (int i = 3; i < argc; ++i) {
        char *end;
        errno = 0;
        long fd = strtol(argv[i], &end, 10);
        if (errno || !argv[i][0] || *end || fd < 5 || fd > INT_MAX
            || fstat((int)fd, &protected[protected_count]) != 0) return false;
        ++protected_count;
    }
    return true;
}

static int run(int argc, char **argv)
{
    if (argc < 3 || argc > 3 + MAX_PROTECTED || !valid_relative(argv[1])) return REJECTED;
    bool dir = !strcmp(argv[2], "dir");
    if (!dir && strcmp(argv[2], "file")) return REJECTED;
    struct stat root, system_root, target;
    if (!read_protected(argc, argv) || !trusted_dir(ROOT_FD) || fstat(ROOT_FD, &root) != 0
        || stat("/", &system_root) != 0 || same_inode(&root, &system_root)) return REJECTED;

    if (!name_is_absent(ROOT_FD, STAGE)) return RECOVERY;
    if (fstat(TARGET_FD, &target) != 0 || !trusted(&target) || target.st_dev != root.st_dev
        || dir != S_ISDIR(target.st_mode)) return REJECTED;

    char relative[PATH_MAX];
    strcpy(relative, argv[1]);
    char *name = strrchr(relative, '/');
    const char *parent_name = ".";
    if (name) {
        *name++ = '\0';
        parent_name = relative;
    } else name = relative;

    int parent = open_parent(parent_name);
    if (parent < 0) return REJECTED;
    struct node *planned = inspect(parent, name, 0);
    int result = REJECTED;
    if (planned && same_inode(&planned->stat, &target)) {
        result = wipe(parent, parent_name, name, argv[1], planned);
    }
    free_tree(planned);
    close(parent);
    return result;
}

int main(int argc, char **argv)
{
    int result = run(argc, argv);
    if (result == REJECTED) fputs("RESET_WIPE_REJECTED\n", stderr);
    if (result == RECOVERY) fputs("RESET_WIPE_RECOVERY_REQUIRED\n", stderr);
    return result;
}
