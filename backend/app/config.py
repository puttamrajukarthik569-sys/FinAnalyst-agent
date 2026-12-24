from functools import lru_cache
from typing import List

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    groq_api_key: str = Field(default="", alias="GROQ_API_KEY")
    llm_provider: str = Field(default="groq", alias="LLM_PROVIDER")
    llm_model: str = Field(default="llama-3.3-70b-versatile", alias="LLM_MODEL")
    llm_temperature: float = Field(default=0.1, alias="LLM_TEMPERATURE")
    llm_base_url: str = Field(default="", alias="LLM_BASE_URL")
    openai_api_key: str = Field(default="", alias="OPENAI_API_KEY")
    google_api_key: str = Field(default="", alias="GOOGLE_API_KEY")

    database_url: str = Field(
        default="postgresql+asyncpg://finpulse:finpulse@localhost:5432/finpulse",
        alias="DATABASE_URL",
    )
    embedding_model: str = Field(
        default="sentence-transformers/all-MiniLM-L6-v2",
        alias="EMBEDDING_MODEL",
    )
    rag_dense_enabled: bool = Field(default=False, alias="RAG_DENSE_ENABLED")
    rag_corpus_max_chunks: int = Field(default=5000, ge=1, le=50000, alias="RAG_CORPUS_MAX_CHUNKS")
    rag_top_k: int = Field(default=5, alias="RAG_TOP_K")
    pdf_storage_dir: str = Field(default="./data/pdfs", alias="PDF_STORAGE_DIR")
    cors_origins: str = Field(
        default="http://localhost:5173,http://127.0.0.1:5173",
        alias="CORS_ORIGINS",
    )

    @property
    def cors_origin_list(self) -> List[str]:
        return [item.strip() for item in self.cors_origins.split(",") if item.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
