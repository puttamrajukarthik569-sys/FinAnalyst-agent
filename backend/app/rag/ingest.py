from pathlib import Path
from typing import Iterable

from pypdf import PdfReader
from sqlalchemy import delete
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import DocumentChunk
from app.rag.embeddings import get_embedding_model


def split_text(text: str, chunk_size: int = 1000, overlap: int = 160) -> Iterable[str]:
    text = " ".join(text.split())
    if not text:
        return []
    chunks = []
    start = 0
    while start < len(text):
        end = min(start + chunk_size, len(text))
        chunks.append(text[start:end])
        if end == len(text):
            break
        start = end - overlap
    return chunks


async def ingest_pdf(
    session: AsyncSession,
    pdf_path: str | Path,
    replace: bool = True,
) -> int:
    path = Path(pdf_path)
    reader = PdfReader(str(path))
    embedder = get_embedding_model()

    if replace:
        await session.execute(delete(DocumentChunk).where(DocumentChunk.doc_name == path.name))

    records = []
    for page_number, page in enumerate(reader.pages, start=1):
        page_text = page.extract_text() or ""
        for chunk_text in split_text(page_text):
            if len(chunk_text.strip()) < 20:
                continue
            embedding = embedder.encode(chunk_text, normalize_embeddings=True).tolist()
            records.append(
                DocumentChunk(
                    doc_name=path.name,
                    page_number=page_number,
                    content=chunk_text,
                    embedding=embedding,
                )
            )

    session.add_all(records)
    await session.commit()
    return len(records)
