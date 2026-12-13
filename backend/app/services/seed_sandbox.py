"""Sandbox workflows: SauceDemo, The Internet and a local OWASP Juice Shop.

Same rules as `seed_demo`: idempotent (every row is looked up by name before it is created) and
every secret comes from settings, never from this file. The usernames below are public test
accounts, not secrets. A credentialed target is skipped, with a log line that holds no value,
when its settings are empty or FERNET_KEY is empty; The Internet needs no credential.
"""

import logging
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession

from app.config import Settings
from app.models import Credential, Profile, Workflow, WorkflowStep
from app.models.enums import ProfileType, StepAction
from app.schemas.workflows import StepInput
from app.services import crypto
from app.services.seed_demo import ensure_resume, make_step

logger = logging.getLogger(__name__)

SAUCEDEMO_URL = "https://www.saucedemo.com"
SAUCEDEMO_USERS = ("standard_user", "problem_user")
INTERNET_URL = "https://the-internet.herokuapp.com"
JUICE_SHOP_URL = "http://juice-shop:3000"
JUICE_SHOP_CREDENTIAL_NAME = "Juice Shop (local)"
PROFILE_NAME = "Sandbox shopper"
PROFILE_DATA: dict[str, Any] = {
    "first_name": "Rahul",
    "last_name": "Shah",
    "postal_code": "380001",
    "feedback_comment": "Smooth checkout, the self-healing demo works well.",
    "editor_text": "Typed into the editor frame by the automation run.",
}
SLOW_TIMEOUT_MS = 15_000
# Public sandboxes are sometimes slow to answer; the default 8 s timed out on a live run.
GOTO_TIMEOUT_MS = 30_000

Entry = tuple[StepAction, str, dict[str, Any]]


@dataclass(frozen=True)
class WorkflowSpec:
    name: str
    description: str
    start_url: str
    steps: list[StepInput]
    credential_name: str | None = None
    uses_profile: bool = False


@dataclass
class _Context:
    session: AsyncSession
    settings: Settings
    credentials: dict[str, Credential] = field(default_factory=dict)
    profile: Profile | None = None


def _entry(action: StepAction, intent: str, **fields: Any) -> Entry:
    return action, intent, fields


def _steps(entries: list[Entry]) -> list[StepInput]:
    return [
        make_step(order, action, intent, **fields)
        for order, (action, intent, fields) in enumerate(entries, start=1)
    ]


def _goto(intent: str, url: str) -> Entry:
    return _entry(StepAction.GOTO, intent, options={"url": url}, timeout_ms=GOTO_TIMEOUT_MS)


def _click(intent: str, selector: str, *fallbacks: str, timeout_ms: int | None = None) -> Entry:
    extra = {} if timeout_ms is None else {"timeout_ms": timeout_ms}
    return _entry(
        StepAction.CLICK, intent, selector=selector, fallback_selectors=list(fallbacks), **extra
    )


def _fill(intent: str, selector: str, template: str, *fallbacks: str) -> Entry:
    return _entry(
        StepAction.FILL,
        intent,
        selector=selector,
        fallback_selectors=list(fallbacks),
        value_template=template,
    )


def _assert(intent: str, selector: str, expected: str, *fallbacks: str) -> Entry:
    return _entry(
        StepAction.ASSERT_TEXT,
        intent,
        selector=selector,
        fallback_selectors=list(fallbacks),
        options={"expected": expected},
    )


def _wait(intent: str, selector: str, timeout_ms: int = SLOW_TIMEOUT_MS) -> Entry:
    return _entry(
        StepAction.WAIT_FOR,
        intent,
        selector=selector,
        timeout_ms=timeout_ms,
        options={"state": "visible"},
    )


def saucedemo_steps() -> list[StepInput]:
    return _steps(
        [
            _goto("Open the SauceDemo login page", "{{workflow.start_url}}"),
            _fill(
                "Username field", "#user-name", "{{credential.username}}", "[data-test=username]"
            ),
            _fill("Password field", "#password", "{{credential.password}}", "[data-test=password]"),
            _click("Login button", "#login-button", "[data-test=login-button]"),
            _wait("The product list has loaded", ".inventory_list"),
            _click(
                "Add the backpack to the cart",
                "#add-to-cart-sauce-labs-backpack",
                "[data-test=add-to-cart-sauce-labs-backpack]",
            ),
            _click("Open the cart", ".shopping_cart_link", "[data-test=shopping-cart-link]"),
            _click("Checkout button", "#checkout", "[data-test=checkout]"),
            _fill(
                "First name field", "#first-name", "{{profile.first_name}}", "[data-test=firstName]"
            ),
            _fill("Last name field", "#last-name", "{{profile.last_name}}", "[data-test=lastName]"),
            _fill(
                "Postal code field",
                "#postal-code",
                "{{profile.postal_code}}",
                "[data-test=postalCode]",
            ),
            _click("Continue button", "#continue", "[data-test=continue]"),
            _click("Finish button", "#finish", "[data-test=finish]"),
            _assert(
                "The order confirmation is shown",
                ".complete-header",
                "Thank you for your order",
                "[data-test=complete-header]",
            ),
        ]
    )


def dynamic_loading_steps() -> list[StepInput]:
    return _steps(
        [
            _goto("Open the dynamic loading example", "{{workflow.start_url}}"),
            _click("Start button", "#start button"),
            _wait("The loaded text appears after the spinner", "#finish h4"),
            _assert("The loaded text says Hello World", "#finish h4", "Hello World!"),
        ]
    )


def iframe_steps() -> list[StepInput]:
    return _steps(
        [
            _goto("Open the editor page", "{{workflow.start_url}}"),
            _entry(
                StepAction.SWITCH_FRAME,
                "Switch into the TinyMCE editor frame",
                selector="#mce_0_ifr",
                fallback_selectors=["iframe.tox-edit-area__iframe"],
                timeout_ms=SLOW_TIMEOUT_MS,
            ),
            _fill(
                "Editor body", "#tinymce", "{{profile.editor_text}}", "body[contenteditable=true]"
            ),
            _assert("The editor holds the typed text", "#tinymce", "{{profile.editor_text}}"),
        ]
    )


def file_upload_steps() -> list[StepInput]:
    return _steps(
        [
            _goto("Open the upload page", "{{workflow.start_url}}"),
            _entry(
                StepAction.UPLOAD,
                "Choose the demo resume",
                selector="#file-upload",
                options={"file_template": "{{profile.files.resume}}"},
            ),
            _click("Upload button", "#file-submit"),
            _assert("The page confirms the upload", "#content h3", "File Uploaded!"),
        ]
    )


def file_download_steps() -> list[StepInput]:
    # The file list is user-contributed and changes, so the first .txt link is taken, not a name.
    return _steps(
        [
            _goto("Open the download page", "{{workflow.start_url}}"),
            _entry(
                StepAction.DOWNLOAD,
                "Download the first text file in the list",
                selector='.example a[href$=".txt"] >> nth=0',
                timeout_ms=SLOW_TIMEOUT_MS,
            ),
        ]
    )


def js_alert_steps() -> list[StepInput]:
    # Playwright accepts an alert on its own, so the check reads what the page logged after it.
    return _steps(
        [
            _goto("Open the JavaScript alerts page", "{{workflow.start_url}}"),
            _click("Click for JS Alert", 'button[onclick="jsAlert()"]'),
            _assert("The page logged the alert", "#result", "You successfully clicked an alert"),
        ]
    )


def juice_shop_steps() -> list[StepInput]:
    return _steps(
        [
            _goto("Open the Juice Shop login page", "{{workflow.start_url}}"),
            _entry(
                StepAction.DISMISS_MODAL,
                "Close the welcome banner",
                selector='button[aria-label="Close Welcome Banner"]',
            ),
            _entry(
                StepAction.DISMISS_MODAL,
                "Accept the cookie notice",
                selector='a[aria-label="dismiss cookie message"]',
            ),
            _fill("Email field", "#email", "{{credential.username}}"),
            _fill("Password field", "#password", "{{credential.password}}"),
            _click("Log in button", "#loginButton"),
            _click("Open the account menu", "#navbarAccount"),
            _wait("The menu offers Logout, so the login worked", "#navbarLogoutButton"),
            _goto("Open the feedback page", f"{JUICE_SHOP_URL}/#/contact"),
            _wait("The feedback form has loaded", "#comment"),
            _fill("Comment field", "#comment", "{{profile.feedback_comment}}"),
            _wait("The CAPTCHA is shown", "#captcha"),
            _assert("The page is the feedback form", "app-contact h1", "Customer Feedback"),
        ]
    )


def _internet_spec(
    name: str, description: str, path: str, steps: list[StepInput], uses_profile: bool = False
) -> WorkflowSpec:
    return WorkflowSpec(
        name=name,
        description=description,
        start_url=f"{INTERNET_URL}{path}",
        steps=steps,
        uses_profile=uses_profile,
    )


def internet_specs() -> list[WorkflowSpec]:
    return [
        _internet_spec(
            "The Internet - dynamic loading",
            "Starts the loader and waits for the element that renders after 5 seconds",
            "/dynamic_loading/2",
            dynamic_loading_steps(),
        ),
        _internet_spec(
            "The Internet - iframe",
            "Types into the TinyMCE editor inside an iframe",
            "/iframe",
            iframe_steps(),
            uses_profile=True,
        ),
        _internet_spec(
            "The Internet - file upload",
            "Uploads the demo resume and checks the confirmation",
            "/upload",
            file_upload_steps(),
            uses_profile=True,
        ),
        _internet_spec(
            "The Internet - file download",
            "Downloads the first .txt file the page lists and keeps it as a run artifact",
            "/download",
            file_download_steps(),
        ),
        _internet_spec(
            "The Internet - JS alerts",
            "Triggers a JS alert and checks the result the page logs",
            "/javascript_alerts",
            js_alert_steps(),
        ),
    ]


def saucedemo_specs() -> list[WorkflowSpec]:
    standard, problem = SAUCEDEMO_USERS
    return [
        WorkflowSpec(
            name="SauceDemo checkout",
            description="Logs in as standard_user, buys the backpack and checks the confirmation",
            start_url=SAUCEDEMO_URL,
            steps=saucedemo_steps(),
            credential_name=_saucedemo_credential_name(standard),
            uses_profile=True,
        ),
        WorkflowSpec(
            name="SauceDemo checkout (problem_user)",
            description=(
                "Edge-case demo: the same checkout as problem_user, whose pages misbehave "
                "(it may need healing or fail at the checkout fields)"
            ),
            start_url=SAUCEDEMO_URL,
            steps=saucedemo_steps(),
            credential_name=_saucedemo_credential_name(problem),
            uses_profile=True,
        ),
    ]


def juice_shop_spec() -> WorkflowSpec:
    return WorkflowSpec(
        name="Juice Shop feedback",
        description=(
            "Logs in to the local Juice Shop and fills the feedback form. It stops at the "
            "arithmetic CAPTCHA, which no step can solve, so nothing is submitted"
        ),
        start_url=f"{JUICE_SHOP_URL}/#/login",
        steps=juice_shop_steps(),
        credential_name=JUICE_SHOP_CREDENTIAL_NAME,
        uses_profile=True,
    )


def _saucedemo_credential_name(username: str) -> str:
    return f"SauceDemo {username}"


async def _get_or_create_credential(
    ctx: _Context, name: str, site_url: str, username: str, password: str
) -> None:
    existing = await ctx.session.scalar(
        select(Credential).where(Credential.name == name, Credential.site_url == site_url)
    )
    if existing is None:
        existing = Credential(
            name=name,
            site_url=site_url,
            username=username,
            password_encrypted=crypto.encrypt(password, ctx.settings),
        )
        ctx.session.add(existing)
        await ctx.session.flush()
    ctx.credentials[name] = existing


async def _ensure_profile(ctx: _Context) -> Profile:
    if ctx.profile is not None:
        return ctx.profile
    existing = await ctx.session.scalar(select(Profile).where(Profile.name == PROFILE_NAME))
    if existing is None:
        document = await ensure_resume(ctx.session, ctx.settings.artifacts_dir)
        existing = Profile(
            name=PROFILE_NAME,
            type=ProfileType.CUSTOM,
            data=PROFILE_DATA,
            files={"resume": str(document.id)},
        )
        ctx.session.add(existing)
        await ctx.session.flush()
    ctx.profile = existing
    return existing


async def _add_workflow(ctx: _Context, spec: WorkflowSpec) -> bool:
    if await ctx.session.scalar(select(Workflow).where(Workflow.name == spec.name)) is not None:
        return False
    credential = ctx.credentials[spec.credential_name] if spec.credential_name else None
    profile = await _ensure_profile(ctx) if spec.uses_profile else None
    workflow = Workflow(
        name=spec.name,
        description=spec.description,
        start_url=spec.start_url,
        credential_id=credential.id if credential else None,
        profile_id=profile.id if profile else None,
    )
    ctx.session.add(workflow)
    await ctx.session.flush()
    ctx.session.add_all(
        WorkflowStep(workflow_id=workflow.id, **step.model_dump(exclude={"id"}))
        for step in spec.steps
    )
    return True


async def _seed_all(ctx: _Context, specs: list[WorkflowSpec]) -> int:
    return sum([await _add_workflow(ctx, spec) for spec in specs])


async def _seed_saucedemo(ctx: _Context) -> int:
    password = ctx.settings.saucedemo_password.get_secret_value()
    if not password:
        logger.warning("SAUCEDEMO_PASSWORD is empty: skipping the SauceDemo workflows")
        return 0
    for username in SAUCEDEMO_USERS:
        await _get_or_create_credential(
            ctx, _saucedemo_credential_name(username), SAUCEDEMO_URL, username, password
        )
    return await _seed_all(ctx, saucedemo_specs())


async def _seed_juice_shop(ctx: _Context) -> int:
    email = ctx.settings.juiceshop_email
    password = ctx.settings.juiceshop_password.get_secret_value()
    if not email or not password:
        logger.warning("JUICESHOP_EMAIL or JUICESHOP_PASSWORD is empty: skipping Juice Shop")
        return 0
    await _get_or_create_credential(
        ctx, JUICE_SHOP_CREDENTIAL_NAME, JUICE_SHOP_URL, email, password
    )
    return await _seed_all(ctx, [juice_shop_spec()])


async def seed_sandbox_workflows(engine: AsyncEngine, settings: Settings) -> int:
    """Create the sandbox workflows that are absent. Returns how many were added."""
    async with AsyncSession(engine, expire_on_commit=False) as session:
        ctx = _Context(session=session, settings=settings)
        created = await _seed_all(ctx, internet_specs())
        if settings.fernet_key.get_secret_value():
            created += await _seed_saucedemo(ctx)
            created += await _seed_juice_shop(ctx)
        else:
            logger.warning("FERNET_KEY is empty: skipping the SauceDemo and Juice Shop workflows")
        await session.commit()
    return created
