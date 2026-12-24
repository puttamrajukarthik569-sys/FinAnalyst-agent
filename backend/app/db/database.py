from collections.abc import AsyncIterator

from sqlalchemy import text
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.engine import make_url

from app.config import get_settings
from app.db.models import Base


settings = get_settings()
database_url = make_url(settings.database_url)
if database_url.drivername in {"postgres", "postgresql"}:
    database_url = database_url.set(drivername="postgresql+asyncpg")

connect_args = {}
database_query = dict(database_url.query)
sslmode = database_query.pop("sslmode", None)
if isinstance(sslmode, tuple):
    sslmode = sslmode[0] if sslmode else None
if sslmode:
    connect_args["ssl"] = str(sslmode)
database_url = database_url.set(query=database_query)

engine: AsyncEngine = create_async_engine(
    database_url,
    pool_pre_ping=True,
    pool_size=2,
    max_overflow=0,
    pool_timeout=30,
    connect_args=connect_args,
)
SessionLocal = async_sessionmaker(
    bind=engine,
    class_=AsyncSession,
    expire_on_commit=False,
)


async def get_db() -> AsyncIterator[AsyncSession]:
    async with SessionLocal() as session:
        yield session


async def init_db() -> None:
    async with engine.begin() as connection:
        await connection.execute(text("CREATE EXTENSION IF NOT EXISTS vector"))
        await connection.run_sync(Base.metadata.create_all)
