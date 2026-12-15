"""Compare the Rust fee engine with an independent integer reference."""
import json
import random
import subprocess

MAX = 2**256 - 1
FRACTIONS = {"cancun": 3_338_477, "prague": 5_007_716}


def reference(case):
    op = case["op"]
    if op == "format":
        whole, fraction = divmod(int(case["wei"]), 10**9)
        return {"value": str(whole) + ("." + f"{fraction:09}".rstrip("0") if fraction else "")}
    if op == "blob":
        denominator = FRACTIONS[case["fork"]]
        numerator = int(case["excess"])
        accumulator, output, i = denominator, 0, 1
        while accumulator:
            output += accumulator
            if output // denominator > MAX:
                return {"error": "ArithmeticOverflow"}
            accumulator = accumulator * numerator // (denominator * i)
            i += 1
        return {"value": str(output // denominator)}
    base = int(case["base"])
    if op == "dynamic":
        cap, tip = int(case["cap"]), int(case["tip"])
        if tip > cap:
            return {"error": "PriorityFeeExceedsMaxFee"}
        value = None if cap < base else min(tip, cap - base)
    elif op == "legacy":
        price = int(case["price"])
        value = price - base if price >= base else None
    elif op == "next":
        used, limit = int(case["used"]), int(case["limit"])
        if limit < 5000:
            return {"error": "InvalidGasLimit"}
        if used > limit:
            return {"error": "GasUsedExceedsGasLimit"}
        target = limit // 2
        change = base * abs(used - target) // target // 8
        value = base + max(change, 1) if used > target else base - change
        if value > MAX:
            return {"error": "ArithmeticOverflow"}
    else:
        raise ValueError(op)
    return {"value": None if value is None else str(value)}


def cases():
    rng = random.Random(1559)
    values = [0, 1, 10**9, 2**200, MAX]
    for value in values:
        yield {"op": "format", "wei": str(value)}
        yield {"op": "next", "base": str(value), "used": "5000", "limit": "5000"}
    for used, limit in [(0, 4999), (5001, 5000), (2500, 5000), (0, 5000)]:
        yield {"op": "next", "base": "1000", "used": str(used), "limit": str(limit)}
    for _ in range(100):
        base, cap, tip = (rng.getrandbits(rng.choice([8, 64, 200, 256])) for _ in range(3))
        yield {"op": "dynamic", "base": str(base), "cap": str(cap), "tip": str(tip)}
        yield {"op": "legacy", "base": str(base), "price": str(cap)}
        limit = rng.randrange(5000, 100_000_000)
        yield {"op": "next", "base": str(base), "used": str(rng.randrange(limit + 1)), "limit": str(limit)}
    for fork, fraction in FRACTIONS.items():
        for excess in [0, 1, fraction, 2 * fraction, 10 * fraction, 200 * fraction]:
            yield {"op": "blob", "fork": fork, "excess": str(excess)}


def main():
    vectors = list(cases())
    result = subprocess.run(
        ["cargo", "run", "--quiet", "--locked", "-p", "fee-engine", "--example", "fee_parity"],
        input="".join(json.dumps(case) + "\n" for case in vectors),
        text=True, capture_output=True, check=True,
    )
    actual = [json.loads(line) for line in result.stdout.splitlines()]
    if len(actual) != len(vectors):
        raise AssertionError(f"Expected {len(vectors)} results, received {len(actual)}")
    for case, result in zip(vectors, actual, strict=True):
        expected = reference(case)
        if result != expected:
            raise AssertionError(f"{case}: Rust {result}, Python {expected}")
    print(f"Fee parity passed for {len(vectors)} cases")


if __name__ == "__main__":
    main()
