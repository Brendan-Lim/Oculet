"""Deterministic scalar predicates shared by native Relate and browser WASM."""

PREDICATES = {
    "timeline": "RETURN $due < $available AS violated",
    "capacity": "RETURN $reserved + $requested > $capacity AS violated",
    "capability": """
        RETURN CASE WHEN $status IN ['cancelled','withdrawn','unavailable'] THEN true
                    WHEN $status IN ['available','active'] THEN false
                    ELSE null END AS violated
    """,
}


def violated(conn, name, **inputs):
    return conn.execute(PREDICATES[name], inputs).single()["violated"]
