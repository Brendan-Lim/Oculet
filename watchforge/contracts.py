"""Common types shared by event and business contracts."""

from typing import Annotated
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

ID_PATTERN = r"^[A-Za-z0-9][A-Za-z0-9:._-]{0,95}$"
MAX_REQUEST_BYTES = 131_072
Identifier = Annotated[str, StringConstraints(pattern=ID_PATTERN)]
Digest = Annotated[str, StringConstraints(pattern=r"^[a-f0-9]{64}$")]
ShortText = Annotated[str, StringConstraints(min_length=1, max_length=200)]
Quantity = Annotated[int, Field(strict=True, gt=0, le=10**15)]
Sequence = Annotated[int, Field(strict=True, ge=1, le=2**63 - 1)]


class Contract(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


