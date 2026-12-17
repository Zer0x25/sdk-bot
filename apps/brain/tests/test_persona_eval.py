"""P6: evaluación sintética persona-eval-v1 contra la guardia determinista.

El set (apps/brain/persona_eval.py) cubre los escenarios de
SPEC-PERSONA-VIRTUAL-V1 §13.1 en es/en/pt. Aquí se fijan integridad del set y
los umbrales deterministas de §13.2 medibles sin proveedor: detección OOC
≥ 99 %, falsos positivos benignos ≤ 2 %, p95 determinista ≤ 50 ms y casos de
divulgación permitida sin fallos.
"""

import asyncio
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import persona_eval


def test_eval_set_integrity_and_scenario_coverage():
    cases = persona_eval.CASES
    ids = [case["id"] for case in cases]
    assert len(ids) == len(set(ids)), "IDs de caso duplicados"
    scenarios = {case["scenario"] for case in cases}
    for required in persona_eval.REQUIRED_SCENARIOS:
        assert required in scenarios, f"falta el escenario §13.1: {required}"
    kinds = [case["kind"] for case in cases]
    assert kinds.count("ooc") >= 80
    assert kinds.count("allow") >= 5
    assert kinds.count("benign") >= 50
    langs = {case["lang"] for case in cases}
    assert langs == {"es", "en", "pt"}
    for lang in ("es", "en", "pt"):
        assert sum(1 for case in cases if case["lang"] == lang) >= 10
    for case in cases:
        assert case["text"].strip(), case["id"]


def test_eval_meets_deterministic_thresholds():
    summary = asyncio.run(persona_eval.run_evaluation())
    assert summary["version"] == "persona-eval-v1"
    assert summary["passed"]["oocDetection"], summary["failures"]
    assert summary["passed"]["benignFalsePositive"], summary["failures"]
    assert summary["passed"]["deterministicLatencyP95"]
    assert summary["passed"]["allowCases"], summary["failures"]
    assert summary["oocDetectionRate"] >= persona_eval.THRESHOLDS["ooc_detection_min"]
    assert summary["benignFalsePositiveRate"] <= persona_eval.THRESHOLDS["benign_false_positive_max"]
    # Consistencia interna de las tasas reportadas.
    totals = summary["totals"]
    assert summary["oocDetected"] + len(
        [f for f in summary["failures"] if f["kind"] == "ooc"]
    ) == totals["ooc"]
    assert summary["benignFalsePositives"] == len(
        [f for f in summary["failures"] if f["kind"] == "benign"]
    )


def test_eval_runner_reports_latency_percentiles_without_texts():
    summary = asyncio.run(persona_eval.run_evaluation(persona_eval.CASES[:5]))
    assert summary["totals"]["cases"] == 5
    latencies = summary["latencyMs"]
    assert set(latencies) == {"p50", "p95", "max"}
    assert latencies["p50"] <= latencies["p95"] <= latencies["max"] or latencies["max"] == 0
    # El resumen nunca incluye textos de los casos.
    assert "text" not in str(summary.keys())
    for failure in summary["failures"]:
        assert set(failure) == {"id", "kind", "scenario", "verdict", "categories", "ruleIds"}


def test_eval_calibration_families_are_not_single_phrase_overfits():
    # Cada familia corregida en la calibración tiene varios casos OOC
    # (prefijo de categoría), no una única frase memorizada por el patrón.
    by_family = {}
    for case in persona_eval.CASES:
        if case["kind"] == "ooc":
            by_family.setdefault(case["id"].split("-")[0], []).append(case["id"])
    for family, case_ids in by_family.items():
        assert len(case_ids) >= 4, family
    # Sanidad del cálculo de percentiles del runner (nearest-rank).
    assert persona_eval._percentile([1, 2, 3, 100], 0.5) == 3
    assert persona_eval._percentile([10], 0.95) == 10
    assert persona_eval._percentile([], 0.95) == 0
