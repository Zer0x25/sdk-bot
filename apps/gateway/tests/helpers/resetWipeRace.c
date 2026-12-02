#define _GNU_SOURCE
#include <dlfcn.h>
#include <errno.h>
#include <fcntl.h>
#include <signal.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

static bool captured;

static bool mode(const char *name)
{
    const char *value = getenv("SDK_WIPE_FIXTURE");
    return value && strcmp(value, name) == 0;
}

static void require(bool success)
{
    if (!success) _exit(99);
}

int renameat2(int from, const char *name, int to, const char *destination, unsigned flags)
{
    int (*real_rename)(int, const char *, int, const char *, unsigned) = dlsym(RTLD_NEXT, "renameat2");
    require(real_rename != NULL);
    if (strcmp(destination, "entry") != 0) return real_rename(from, name, to, destination, flags);

    if (mode("before-capture")) {
        require(renameat(from, name, from, "parked") == 0);
        require(renameat(from, "replacement", from, name) == 0);
    }
    if (mode("parent-moved")) {
        require(renameat(3, "queue", 3, "parked") == 0);
        require(mkdirat(3, "queue", 0700) == 0);
    }

    int result = real_rename(from, name, to, destination, flags);
    if (result != 0) return result;
    captured = true;

    if (mode("source-reused")) require(renameat(from, "replacement", from, name) == 0);
    if (mode("descendant-changed")) {
        int dir = openat(to, destination, O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
        require(dir >= 0);
        require(renameat(dir, "message", from, "parked") == 0);
        require(renameat(from, "replacement", dir, "message") == 0);
        close(dir);
    }
    if (mode("killed")) raise(SIGKILL);
    return result;
}

int fsync(int fd)
{
    int (*real_fsync)(int) = dlsym(RTLD_NEXT, "fsync");
    require(real_fsync != NULL);
    if (captured && mode("sync-fails")) {
        errno = EIO;
        return -1;
    }
    return real_fsync(fd);
}

int unlinkat(int fd, const char *name, int flags)
{
    int (*real_unlink)(int, const char *, int) = dlsym(RTLD_NEXT, "unlinkat");
    require(real_unlink != NULL);
    if (captured && mode("partial") && strcmp(name, "z-second") == 0) {
        errno = EIO;
        return -1;
    }
    return real_unlink(fd, name, flags);
}
