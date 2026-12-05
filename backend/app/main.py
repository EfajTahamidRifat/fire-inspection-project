from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text

from app.config import get_settings
from app.db import engine
from app.routers import audit_log, auth, customers, dashboard, inspections, media, prices, public, quotes, settings, sync, users

s = get_settings()
app = FastAPI(
    title=s.app_name,
    version="0.1.0",
    docs_url="/api/docs" if s.environment != "production" else None,
    redoc_url=None,
    openapi_url="/api/openapi.json" if s.environment != "production" else None,
)

if s.cors_origin_list:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=s.cors_origin_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["Authorization", "Content-Type"],
        expose_headers=["X-Total-Count"],
    )


@app.middleware("http")
async def security_headers(request, call_next):
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    return response


API = "/api/v1"
for r in (public, auth, users, settings, customers, prices, inspections, media, quotes, sync, dashboard, audit_log):
    app.include_router(r.router, prefix=API)


@app.get("/api/health", tags=["health"])
def health():
    with engine.connect() as c:
        c.execute(text("select 1"))
    return {"status": "ok"}
