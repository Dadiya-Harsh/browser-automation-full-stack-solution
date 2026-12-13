"""Demo data: the "Add candidate - mock portal" workflow with its credential and profile.

Idempotent: every row is looked up before it is created, so restarts never duplicate anything.
The credential comes from PORTAL_USERNAME / PORTAL_PASSWORD and is encrypted with the Fernet key,
so seeding is skipped without any of the three.
"""

import logging
import uuid
from pathlib import Path
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession

from app.config import Settings
from app.models import Credential, Document, Profile, Workflow, WorkflowStep
from app.models.enums import DocStatus, ProfileType, StepAction
from app.schemas.workflows import StepInput
from app.services import crypto, storage

logger = logging.getLogger(__name__)

PORTAL_URL = "http://mock-portal"
# `modal=0` keeps the portal's random cookie popup out of the demo; step 2 still handles it.
START_URL = f"{PORTAL_URL}/login?modal=0"
WORKFLOW_NAME = "Add candidate - mock portal"
CREDENTIAL_NAME = "Mock portal (demo)"
PROFILE_NAME = "Demo candidate"
RESUME_ID = uuid.uuid5(uuid.NAMESPACE_URL, "autofill-agent/demo/resume")
RESUME_FILENAME = "demo-resume.pdf"
# A minimal but well-formed PDF; the portal only checks the extension and size.
RESUME_BYTES = (
    b"%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n"
    b"2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n"
    b"3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\n"
    b"trailer<</Root 1 0 R>>\n%%EOF\n"
)
PROFILE_DATA: dict[str, Any] = {
    "full_name": "Rahul Shah",
    "email": "rahul.shah@example.com",
    "phone": "+91 90000 00000",
    "date_of_birth": "1998-04-12",
    "current_role": "Software Engineer",
    "years_of_experience": "3",
    "skills": ["Python", "FastAPI", "PostgreSQL"],
    "notice_period_days": "30",
    "willing_to_relocate": True,
}
LONG_TIMEOUT_MS = 15_000
SUCCESS_SELECTOR = "#success-message, #save-confirmation"


def make_step(order: int, action: StepAction, intent: str, **fields: Any) -> StepInput:
    return StepInput(order=order, action=action, intent=intent, **fields)


def demo_steps() -> list[StepInput]:
    """The v1 selectors of mock-portal/src (see mock-portal/README.md), in an order that also works
    on v2: the phone field is left out because v1 shows it on step 1 and v2 on step 2, and the
    portal does not require it."""
    fill = StepAction.FILL
    click = StepAction.CLICK
    return [
        make_step(
            1,
            StepAction.GOTO,
            "Open the portal login page",
            options={"url": "{{workflow.start_url}}"},
        ),
        make_step(
            2,
            StepAction.DISMISS_MODAL,
            "Close the cookie popup if it shows",
            selector="#cookie-accept",
            fallback_selectors=["#cookie-close"],
        ),
        make_step(
            3,
            fill,
            "Username field",
            selector="#username",
            fallback_selectors=["input[name=username]"],
            value_template="{{credential.username}}",
        ),
        make_step(
            4,
            fill,
            "Password field",
            selector="#password",
            fallback_selectors=["input[type=password]"],
            value_template="{{credential.password}}",
        ),
        make_step(5, click, "Log in button", selector="#login-button"),
        make_step(
            6,
            StepAction.WAIT_FOR,
            "Dashboard data has loaded",
            selector="#dashboard-data",
            timeout_ms=LONG_TIMEOUT_MS,
            options={"state": "visible"},
        ),
        make_step(
            7,
            click,
            "Open the Add Candidate page",
            selector='nav[aria-label="Main"] a[href="/candidates/new"]',
        ),
        make_step(
            8,
            fill,
            "Full name field",
            selector="#full-name",
            fallback_selectors=["input[name=full-name]"],
            value_template="{{profile.full_name}}",
        ),
        make_step(
            9,
            fill,
            "Email field",
            selector="#email",
            fallback_selectors=["input[name=email]"],
            value_template="{{profile.email}}",
        ),
        make_step(
            10,
            fill,
            "Date of birth field",
            selector="#date-of-birth",
            fallback_selectors=["input[name=date-of-birth]"],
            value_template="{{profile.date_of_birth}}",
        ),
        make_step(11, click, "Next button on step 1", selector="#next-button"),
        make_step(
            12,
            StepAction.SELECT,
            "Current role dropdown",
            selector="#current-role",
            value_template="{{profile.current_role}}",
            options={"match": "label"},
        ),
        make_step(
            13,
            fill,
            "Years of experience field",
            selector="#years-of-experience",
            value_template="{{profile.years_of_experience}}",
        ),
        make_step(
            14, fill, "Skills field", selector="#skills", value_template="{{profile.skills}}"
        ),
        make_step(
            15,
            fill,
            "Notice period field",
            selector="#notice-period",
            value_template="{{profile.notice_period_days}}",
        ),
        make_step(
            16,
            StepAction.CHECK,
            "Willing to relocate checkbox",
            selector="#relocate",
            value_template="{{profile.willing_to_relocate}}",
        ),
        make_step(17, click, "Next button on step 2", selector="#next-button"),
        make_step(
            18,
            StepAction.UPLOAD,
            "Resume upload",
            selector="#resume",
            options={"file_template": "{{profile.files.resume}}"},
        ),
        make_step(19, click, "Submit button", selector="#submit-button"),
        make_step(
            20,
            StepAction.ASSERT_TEXT,
            "Success message names the candidate",
            # v1 and v2 use different ids for the same message; the list matches whichever exists.
            selector=SUCCESS_SELECTOR,
            options={"expected": "Candidate {{profile.full_name}} was added successfully"},
        ),
    ]


async def _get_or_create_credential(session: AsyncSession, settings: Settings) -> Credential:
    existing = await session.scalar(
        select(Credential).where(
            Credential.name == CREDENTIAL_NAME, Credential.site_url == PORTAL_URL
        )
    )
    if existing is not None:
        return existing
    credential = Credential(
        name=CREDENTIAL_NAME,
        site_url=PORTAL_URL,
        username=settings.portal_username,
        password_encrypted=crypto.encrypt(settings.portal_password.get_secret_value(), settings),
    )
    session.add(credential)
    await session.flush()
    return credential


async def ensure_resume(session: AsyncSession, artifacts_dir: Path) -> Document:
    document = await session.get(Document, RESUME_ID)
    if document is not None:
        return document
    kind = storage.ALLOWED_KINDS[".pdf"]
    relative = storage.new_relative_path(RESUME_ID, kind)
    await storage.save_file(artifacts_dir, relative, RESUME_BYTES)
    document = Document(
        id=RESUME_ID,
        filename=RESUME_FILENAME,
        mime_type=kind.mime_type,
        size_bytes=len(RESUME_BYTES),
        storage_path=relative,
        status=DocStatus.DONE,
    )
    session.add(document)
    await session.flush()
    return document


async def _get_or_create_profile(session: AsyncSession, document: Document) -> Profile:
    existing = await session.scalar(select(Profile).where(Profile.name == PROFILE_NAME))
    if existing is not None:
        return existing
    profile = Profile(
        name=PROFILE_NAME,
        type=ProfileType.CANDIDATE,
        data=PROFILE_DATA,
        files={"resume": str(document.id)},
    )
    session.add(profile)
    await session.flush()
    return profile


async def _add_workflow(session: AsyncSession, credential: Credential, profile: Profile) -> None:
    workflow = Workflow(
        name=WORKFLOW_NAME,
        description="Logs in to the mock portal and adds one candidate",
        start_url=START_URL,
        credential_id=credential.id,
        profile_id=profile.id,
        # Headed so a pause keeps the form the run filled in (a headless run relaunches headed).
        headed=True,
    )
    session.add(workflow)
    await session.flush()
    session.add_all(
        WorkflowStep(workflow_id=workflow.id, **step.model_dump(exclude={"id"}))
        for step in demo_steps()
    )


async def seed_demo_workflow(engine: AsyncEngine, settings: Settings) -> bool:
    """Create the demo workflow if absent. Returns True when it was added.

    An existing demo workflow that is not headed gets only `headed` switched on, on every start:
    the seed cannot tell an old seed from a deliberate headless choice, and this workflow is
    demo-only, so the pause demo keeps the form the run filled in.
    """
    if not settings.fernet_key.get_secret_value():
        logger.warning("FERNET_KEY is empty: skipping the demo workflow and credential seed")
        return False
    if not settings.portal_username or not settings.portal_password.get_secret_value():
        logger.warning(
            "PORTAL_USERNAME or PORTAL_PASSWORD is empty: skipping the demo workflow seed"
        )
        return False
    async with AsyncSession(engine, expire_on_commit=False) as session:
        existing = await session.scalar(select(Workflow).where(Workflow.name == WORKFLOW_NAME))
        if existing is not None:
            if not existing.headed:
                existing.headed = True
                await session.commit()
                logger.info("demo workflow switched to headed")
            return False
        credential = await _get_or_create_credential(session, settings)
        document = await ensure_resume(session, settings.artifacts_dir)
        profile = await _get_or_create_profile(session, document)
        await _add_workflow(session, credential, profile)
        await session.commit()
    return True
