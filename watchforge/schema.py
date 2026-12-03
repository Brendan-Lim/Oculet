"""Versioned directory-store schema for Relate 1.2.0."""

SCHEMA_VERSION = 1

UNIQUE_LABELS = ("Workspace", "Subject", "Entity", "Dependency", "Revision", "Event",
                 "Evidence", "ResourceBalance", "Reservation", "SourceStream", "SourceSlot", "Quarantine")

MIGRATIONS = {
    1: (
        *(f"CREATE CONSTRAINT {label.lower()}_id IF NOT EXISTS FOR (n:{label}) REQUIRE n.id IS UNIQUE"
          for label in UNIQUE_LABELS),
        *(f"CREATE CONSTRAINT {label.lower()}_id_required IF NOT EXISTS FOR (n:{label}) REQUIRE n.id IS NOT NULL"
          for label in UNIQUE_LABELS),
        *(f"CREATE CONSTRAINT {label.lower()}_{field}_required IF NOT EXISTS "
          f"FOR (n:{label}) REQUIRE n.{field} IS NOT NULL"
          for label, fields in (("Event", ("payload_hash", "status", "source_namespace", "source_scope")),
                                ("Evidence", ("content_sha256", "event_key")),
                                ("Revision", ("fields_json", "event_key")),
                                ("Resource", ("capacity", "available", "unit")),
                                ("Reservation", ("quantity", "resource_id")),
                                ("ResourceBalance", ("available",)))
          for field in fields),
        "CREATE CONSTRAINT event_hash_type IF NOT EXISTS FOR (n:Event) REQUIRE n.payload_hash IS :: STRING",
        "CREATE CONSTRAINT revision_state_type IF NOT EXISTS FOR (n:Workspace) REQUIRE n.graph_revision IS :: INTEGER",
        "CREATE CONSTRAINT resource_capacity_type IF NOT EXISTS FOR (n:Resource) REQUIRE n.capacity IS :: INTEGER",
        "CREATE CONSTRAINT resource_available_type IF NOT EXISTS FOR (n:Resource) REQUIRE n.available IS :: INTEGER",
        "CREATE CONSTRAINT balance_type IF NOT EXISTS FOR (n:ResourceBalance) REQUIRE n.available IS :: INTEGER",
        "CREATE CONSTRAINT reservation_quantity_type IF NOT EXISTS FOR (n:Reservation) REQUIRE n.quantity IS :: INTEGER",
        "CREATE INDEX event_status IF NOT EXISTS FOR (n:Event) ON (n.status)",
        "CREATE INDEX dependency_subject IF NOT EXISTS FOR (n:Dependency) ON (n.subject_id)",
        "CREATE INDEX dependency_object IF NOT EXISTS FOR (n:Dependency) ON (n.object_id)",
    ),
}


def initialize(conn):
    rows = conn.execute("MATCH (w:Workspace {id:'watchforge'}) RETURN w.schema_version AS version").fetchall()
    if not rows and conn.execute("MATCH (n) RETURN count(n) AS n").single()["n"]:
        raise ValueError("Existing data has no WatchForge schema marker")
    version = rows[0]["version"] if rows else 0
    if type(version) is not int or not 0 <= version <= SCHEMA_VERSION:
        raise ValueError("Unsupported WatchForge schema version")
    for target in range(version + 1, SCHEMA_VERSION + 1):
        # Relate schema statements are replay-safe even if interrupted before the marker.
        for statement in MIGRATIONS[target]:
            conn.execute(statement)
        conn.execute(
            "MERGE (w:Workspace {id:'watchforge'}) "
            "ON CREATE SET w.graph_revision = 0 SET w.schema_version=$version",
            {"version": target},
        )
