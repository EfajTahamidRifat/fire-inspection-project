"""Shapes the AI must return. Anything that doesn't validate is rejected and retried once,
then the finding is flagged for a human."""

from pydantic import BaseModel, Field, field_validator

from app.models import Severity


class ExtractedFinding(BaseModel):
    location_text: str | None = Field(default=None, max_length=200)
    category: str = Field(max_length=80)
    description: str = Field(max_length=2000)
    severity: Severity
    recommended_action: str = Field(max_length=2000)
    confidence: float = Field(ge=0, le=1)


class ExtractResult(BaseModel):
    findings: list[ExtractedFinding] = Field(max_length=50)


class PriceMatch(BaseModel):
    finding_ref: str
    code: str | None  # must be one of the codes we sent, or null
    quantity: float = Field(default=1, gt=0, le=10000)
    confidence: float = Field(ge=0, le=1)

    @field_validator("code")
    @classmethod
    def strip(cls, v: str | None) -> str | None:
        return v.strip() if v else None


class PriceMatchResult(BaseModel):
    matches: list[PriceMatch]


class SummaryResult(BaseModel):
    summary: str = Field(max_length=6000)
