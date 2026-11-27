from __future__ import annotations

from sqlalchemy import inspect
from sqlalchemy.engine import Engine


def migrate_legacy_schema(engine: Engine) -> None:
    if engine.dialect.name != "sqlite":
        inspector = inspect(engine)
        if "holdings" in inspector.get_table_names():
            columns = {column["name"] for column in inspector.get_columns("holdings")}
            if not {"id", "user_id"}.issubset(columns):
                raise RuntimeError(
                    "Legacy non-SQLite schemas need an explicit migration before startup."
                )
        return

    inspector = inspect(engine)
    tables = set(inspector.get_table_names())
    if "holdings" not in tables or "purchase_transactions" not in tables:
        return

    holding_columns = {column["name"] for column in inspector.get_columns("holdings")}
    purchase_columns = {
        column["name"] for column in inspector.get_columns("purchase_transactions")
    }
    holding_primary_key = inspector.get_pk_constraint("holdings").get("constrained_columns", [])
    rebuild_holdings = (
        "id" not in holding_columns
        or "user_id" not in holding_columns
        or holding_primary_key != ["id"]
    )
    add_purchase_owner = "user_id" not in purchase_columns
    if not rebuild_holdings and not add_purchase_owner:
        return

    with engine.connect() as connection:
        connection.exec_driver_sql("PRAGMA foreign_keys=OFF")
        connection.commit()
        try:
            with connection.begin():
                if rebuild_holdings:
                    owner_expression = "user_id" if "user_id" in holding_columns else "NULL"
                    connection.exec_driver_sql(
                        """
                        CREATE TABLE holdings_new (
                            id INTEGER PRIMARY KEY AUTOINCREMENT,
                            user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
                            symbol VARCHAR(12) NOT NULL,
                            company_name VARCHAR(100) NOT NULL,
                            sector VARCHAR(100) NOT NULL,
                            quantity FLOAT NOT NULL,
                            purchase_price FLOAT NOT NULL,
                            current_price FLOAT NOT NULL,
                            created_at DATETIME NOT NULL,
                            updated_at DATETIME NOT NULL,
                            CONSTRAINT uq_holdings_user_symbol UNIQUE (user_id, symbol)
                        )
                        """
                    )
                    connection.exec_driver_sql(
                        f"""
                        INSERT INTO holdings_new (
                            user_id, symbol, company_name, sector, quantity,
                            purchase_price, current_price, created_at, updated_at
                        )
                        SELECT {owner_expression}, symbol, company_name, sector, quantity,
                            purchase_price, current_price, created_at, updated_at
                        FROM holdings
                        """
                    )
                    connection.exec_driver_sql("DROP TABLE holdings")
                    connection.exec_driver_sql("ALTER TABLE holdings_new RENAME TO holdings")
                if add_purchase_owner:
                    connection.exec_driver_sql(
                        "ALTER TABLE purchase_transactions ADD COLUMN "
                        "user_id INTEGER REFERENCES users(id) ON DELETE CASCADE"
                    )
                connection.exec_driver_sql(
                    "CREATE INDEX IF NOT EXISTS ix_holdings_user_id ON holdings (user_id)"
                )
                connection.exec_driver_sql(
                    "CREATE INDEX IF NOT EXISTS ix_purchase_transactions_user_id "
                    "ON purchase_transactions (user_id)"
                )
        finally:
            connection.exec_driver_sql("PRAGMA foreign_keys=ON")
            connection.commit()
