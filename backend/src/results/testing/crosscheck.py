"""Independent reference for the results engine. Reads cases (JSON) and writes expected values using only Python's decimal module.
It shares no code with the TypeScript engine: the band tables below are typed again from the Design Document.
Usage: python3 -I crosscheck.py cases.json out.json
"""
import json
import sys
from decimal import Decimal, ROUND_HALF_UP, getcontext

getcontext().prec = 50

# (grade, min, max) inclusive, from the Design Document table; "F" is the fail band.
TABLES = {
    33: [("A+", "80", "100"), ("A", "70", "79.99"), ("B", "60", "69.99"), ("C", "50", "59.99"), ("D", "40", "49.99"), ("E", "33", "39.99"), ("F", "0", "32.99")],
    40: [("A+", "90", "100"), ("A", "80", "89.99"), ("B", "70", "79.99"), ("C", "60", "69.99"), ("D", "50", "59.99"), ("E", "40", "49.99"), ("F", "0", "39.99")],
    50: [("A+", "90", "100"), ("A", "80", "89.99"), ("B", "70", "79.99"), ("C", "60", "69.99"), ("D", "50", "59.99"), ("F", "0", "49.99")],
}
Q = Decimal("0.01")


def pct(o, m):
    return (o * 100 / m).quantize(Q, rounding=ROUND_HALF_UP)


def grade(table, p):
    for g, lo, hi in table:
        if Decimal(lo) <= p <= Decimal(hi):
            return g
    raise ValueError(p)


def subject(case_pass, table, mx, obt, absent):
    mx = Decimal(mx)
    o = Decimal(0) if absent else Decimal(obt)
    p = pct(o, mx)
    passed = (not absent) and (o * 100 >= mx * case_pass)  # exact comparison, no rounding
    g = grade(table, p)
    if not passed and g != "F":
        g = "F"  # a failing subject never carries a passing grade
    return o, mx, p, g, passed


def run(case):
    pm = case["pass_mark"]
    table = TABLES[pm]
    out = {"subjects": [], "term3": None}
    tot_o = Decimal(0)
    tot_m = Decimal(0)
    all_pass = True
    for s in case["subjects"]:
        o, mx, p, g, passed = subject(pm, table, s["max"], s["obtained"], s["absent"])
        tot_o += o
        tot_m += mx
        all_pass = all_pass and passed
        out["subjects"].append({"obtained": str(o.quantize(Q)), "percentage": str(p), "grade": g, "passed": passed, "display": "ABS" if s["absent"] else str(o.quantize(Q))})
    tp = pct(tot_o, tot_m)
    out["total_obtained"] = str(tot_o.quantize(Q))
    out["total_max"] = str(tot_m.quantize(Q))
    out["percentage"] = str(tp)
    out["outcome"] = "PASS" if all_pass else "FAIL"
    out["overall_grade"] = grade(table, tp) if all_pass else None
    if case.get("earlier"):
        # earlier = [terms 1 and 2], each a list of subjects shaped like case["subjects"]
        terms = case["earlier"] + [case["subjects"]]
        cum = []
        co = Decimal(0)
        cm = Decimal(0)
        cpass = True
        for i in range(len(case["subjects"])):
            o = Decimal(0)
            m = Decimal(0)
            for t in terms:
                s = t[i]
                o += Decimal(0) if s["absent"] else Decimal(s["obtained"])
                m += Decimal(s["max"])
            p = pct(o, m)
            ok = o * 100 >= m * pm
            g = grade(table, p)
            if not ok and g != "F":
                g = "F"
            cpass = cpass and ok
            co += o
            cm += m
            cum.append({"max_total": str(m.quantize(Q)), "obtained_total": str(o.quantize(Q)), "percentage": str(p), "grade": g, "passed": ok})
        out["term3"] = {"subjects": cum, "percentage": str(pct(co, cm)), "outcome": "PASS" if cpass else "FAIL"}
    return out


def ranks(scores):
    # competition ranking: 1, 2, 2, 4
    order = sorted(scores, key=lambda x: -Decimal(x[1]))
    res = {}
    r = 0
    for i, (k, v) in enumerate(order):
        if i == 0 or Decimal(v) != Decimal(order[i - 1][1]):
            r = i + 1
        res[k] = r
    return res


def main():
    data = json.load(open(sys.argv[1]))
    out = {"cases": [run(c) for c in data["cases"]], "rankings": [ranks([(str(i), s) for i, s in enumerate(r)]) for r in data["rankings"]]}
    json.dump(out, open(sys.argv[2], "w"))


main()
