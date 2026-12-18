"""External provider tokens of each user (FEAT-0029, ADR-0037 as amended on 2026-09-24, SC-0122, SC-0159).

Each user keeps their own API token of OpenAI, Claude or OpenRouter, and which one is in use. A token is encrypted at rest with the service key,
tied to the verified subject, and never returned to the browser, logged or audited; the
browser learns whether a token is configured, when it last changed and, as the owner asked
on 2026-09-24, a masked form with the prefix and the last four characters only.
"""
import hashlib
import json
import os
import threading
import uuid
import urllib.error
import urllib.request
from datetime import datetime
from pathlib import Path
from typing import Annotated, Callable, Mapping

from cryptography.fernet import Fernet, InvalidToken
from fastapi import APIRouter, Depends
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, ConfigDict, Field

from .identity import AuditLog, IdentityError, format_instant, parse_instant, require_permission
from .providers import (ANTHROPIC, ANTHROPIC_VERSION, MAX_TEXT_ANSWER, OPENROUTER, NO_PRIVATE_MODEL, PROVIDERS, DataPolicy, ProviderId, open_url,
                        required_models)

OPENAI_MODELS = 'https://api.openai.com/v1/models'


class TokenVault:
    """One encrypted file per user and provider, named by a digest of the subject."""

    def __init__(self, directory: Path, key: str):
        try:
            self.cipher = Fernet(key.encode()) if key else None
        except ValueError:
            self.cipher = None
        self.directory = directory
        self.lock = threading.Lock()

    def _path(self, subject: str, provider: str) -> Path:
        return self.directory / f"{hashlib.sha256(subject.encode()).hexdigest()}-{provider}.json"

    def _require(self) -> Fernet:
        if self.cipher is None:
            raise IdentityError(503, 'Token storage is not configured on this server')
        return self.cipher

    def _write(self, path: Path, content: dict) -> None:
        """Replaces a file in one step, so a reader sees the old content or the new one."""
        self.directory.mkdir(parents=True, exist_ok=True)
        temporary = path.with_suffix(f'.{uuid.uuid4().hex}.tmp')
        temporary.write_text(json.dumps(content))
        os.chmod(temporary, 0o600)
        temporary.replace(path)

    def put(self, subject: str, provider: str, value: str, now: datetime, policy: str | None = None) -> None:
        cipher = self._require()
        content = {'token': cipher.encrypt(value.encode()).decode(), 'hint': masked(value), 'updatedAt': format_instant(now)}
        if PROVIDERS[provider].data_policy:
            content['dataPolicy'] = policy or 'private'
        with self.lock:
            self._write(self._path(subject, provider), content)

    def set_policy(self, subject: str, provider: str, policy: str) -> None:
        """Changes the data policy kept beside a token, which stays as it is."""
        self._require()
        if not PROVIDERS[provider].data_policy:
            raise IdentityError(422, 'This provider has no data option to choose')
        with self.lock:
            try:
                saved = json.loads(self._path(subject, provider).read_text())
            except (OSError, ValueError):
                raise IdentityError(409, f'Save your {PROVIDERS[provider].name} API token first') from None
            self._write(self._path(subject, provider), {**saved, 'dataPolicy': policy})

    def policy(self, subject: str, provider: str) -> str | None:
        """The data policy of a provider that has one; a token stored without it is private."""
        return self.status(subject, provider).get('dataPolicy')

    def status(self, subject: str, provider: str) -> dict:
        self._require()
        choosable = PROVIDERS[provider].data_policy
        try:
            saved = json.loads(self._path(subject, provider).read_text())
        except (OSError, ValueError):
            return {'configured': False, 'updatedAt': None, 'hint': None, **({'dataPolicy': 'private'} if choosable else {})}
        instant = parse_instant(saved.get('updatedAt'))
        return {'configured': True, 'updatedAt': format_instant(instant) if instant else None, 'hint': saved.get('hint'),
                **({'dataPolicy': 'account' if saved.get('dataPolicy') == 'account' else 'private'} if choosable else {})}

    def get(self, subject: str, provider: str) -> str | None:
        """The token for use by the service itself; never sent to the browser."""
        cipher = self._require()
        try:
            saved = json.loads(self._path(subject, provider).read_text())
            return cipher.decrypt(saved['token'].encode()).decode()
        except (OSError, ValueError, KeyError, InvalidToken):
            return None

    def delete(self, subject: str, provider: str) -> None:
        self._require()
        with self.lock:
            self._path(subject, provider).unlink(missing_ok=True)

    def _choice(self, subject: str) -> Path:
        return self.directory / f'{hashlib.sha256(subject.encode()).hexdigest()}-active.json'

    def choose(self, subject: str, provider: str) -> None:
        """Makes a configured provider the one in use. There is one choice per user, replaced in one
        step, so the provider used before stops being so at that same moment."""
        with self.lock:
            if not self.status(subject, provider)['configured']:
                raise IdentityError(409, f'Save your {PROVIDERS[provider].name} API token first')
            self._write(self._choice(subject), {'provider': provider})

    def active(self, subject: str) -> str | None:
        """The provider in use: the chosen one while it has a token, or the only one configured.

        With several tokens and no valid choice there is none: which company receives the drawing
        is never guessed."""
        configured = [provider for provider in PROVIDERS if self.status(subject, provider)['configured']]
        try:
            with self.lock:
                chosen = json.loads(self._choice(subject).read_text()).get('provider')
        except (OSError, ValueError, AttributeError):
            chosen = None
        if chosen in configured:
            return chosen
        return configured[0] if len(configured) == 1 else None


def masked(value: str) -> str:
    """The prefix and the last four characters, enough to recognise a token and never to rebuild it."""
    return value[:3] + '…' + value[-4:]


def check_openai(token: str, pools: dict[str, tuple[str, ...]] | None = None) -> dict:
    """Asks OpenAI for its model list with the token, the cheapest call that proves it works, and
    then which model of each pool the agent tools use its project can reach; neither costs credit."""
    if pools is None:
        pools = required_models()

    def get(url: str) -> int:
        request = urllib.request.Request(url, headers={'Authorization': 'Bearer ' + token})
        with open_url(request, timeout=10) as answer:
            return answer.status
    try:
        if get(OPENAI_MODELS) != 200:
            return {'ok': False, 'detail': 'OpenAI did not accept the token'}
    except urllib.error.HTTPError as error:
        reason = {401: 'OpenAI refused the token', 403: 'The token has no access to the API', 429: 'OpenAI limits the rate or quota of this token'}
        return {'ok': False, 'detail': reason.get(error.code, f'OpenAI answered {error.code}')}
    except (urllib.error.URLError, TimeoutError, OSError):
        return {'ok': False, 'detail': 'OpenAI is unreachable from the server'}
    usable, missing = [], []
    for kind, models in pools.items():
        found = None
        for model in models:
            try:
                get(f'{OPENAI_MODELS}/{model}')
            except urllib.error.HTTPError:
                continue
            except (urllib.error.URLError, TimeoutError, OSError):
                return {'ok': False, 'detail': 'OpenAI is unreachable from the server'}
            found = model
            break
        (usable if found else missing).append(found or f"{kind} ({', '.join(models)})")
    if missing:
        return {'ok': False, 'detail': 'OpenAI accepted the token, but its project can use no model of: ' + '; '.join(missing)
                + '. Allow one in the limits of the OpenAI project, or verify the organization'}
    return {'ok': True, 'detail': 'OpenAI accepted the token; its project will use ' + ' and '.join(usable)}


def check_anthropic(token: str, pools: dict[str, tuple[str, ...]] | None = None) -> dict:
    """Asks Claude which model of the pool the token can use; reading a model costs no credit."""
    pool = (pools or required_models('anthropic'))['text']
    for model in pool:
        request = urllib.request.Request(f'{ANTHROPIC}/models/{model}', headers={'x-api-key': token, 'anthropic-version': ANTHROPIC_VERSION})
        try:
            with open_url(request, timeout=10):
                return {'ok': True, 'detail': f'Claude accepted the token; it will use {model}'}
        except urllib.error.HTTPError as error:
            if error.code == 404:
                continue
            reason = {401: 'Claude refused the token', 403: 'The token has no access to the API', 429: 'Claude limits how many requests this token can make; wait a moment and try again'}
            return {'ok': False, 'detail': reason.get(error.code, f'Claude answered {error.code}')}
        except (urllib.error.URLError, TimeoutError, OSError):
            return {'ok': False, 'detail': 'Claude is unreachable from the server'}
    return {'ok': False, 'detail': 'Claude accepted the token, but offers it none of these models: ' + ', '.join(pool)}


def private_models() -> set[str]:
    """The models OpenRouter lists with an endpoint that meets the private option."""
    with open_url(urllib.request.Request(OPENROUTER + '/endpoints/zdr'), timeout=10) as answer:
        data = json.loads(answer.read(MAX_TEXT_ANSWER)).get('data')
    return {str(entry.get('model_id')) for entry in data if isinstance(entry, dict)} if isinstance(data, list) else set()


def check_openrouter(token: str, policy: str = 'private', pools: dict[str, tuple[str, ...]] | None = None) -> dict:
    """Reads what OpenRouter says of the token itself, and the models its data option leaves,
    which costs no credit."""
    pools = pools or required_models('openrouter')
    request = urllib.request.Request(OPENROUTER + '/key', headers={'Authorization': 'Bearer ' + token})
    try:
        with open_url(request, timeout=10) as answer:
            data = json.loads(answer.read(MAX_TEXT_ANSWER)).get('data')
            data = data if isinstance(data, dict) else {}
        allowed = private_models() if policy == 'private' else None
    except urllib.error.HTTPError as error:
        reason = {401: 'OpenRouter refused the token', 403: 'The token has no access to the API', 429: 'OpenRouter limits how many requests this token can make; wait a moment and try again'}
        return {'ok': False, 'detail': reason.get(error.code, f'OpenRouter answered {error.code}')}
    except (urllib.error.URLError, TimeoutError, OSError):
        return {'ok': False, 'detail': 'OpenRouter is unreachable from the server'}
    except (ValueError, AttributeError):
        return {'ok': False, 'detail': 'OpenRouter answered with something that cannot be read'}
    if data.get('is_management_key') or data.get('is_provisioning_key'):
        return {'ok': False, 'detail': 'This is an OpenRouter management key, which cannot call models; create an API key instead'}
    left = data.get('limit_remaining')
    if isinstance(left, (int, float)) and left <= 0:
        return {'ok': False, 'detail': 'The OpenRouter account or limit of this token has no credit left; add credit in OpenRouter'}
    usable = [next((model for model in pools[kind] if allowed is None or model in allowed), None) for kind in ('image', 'text')]
    if None in usable:
        return {'ok': False, 'detail': NO_PRIVATE_MODEL}
    return {'ok': True, 'detail': 'OpenRouter accepted the token; it will use ' + ' and '.join(usable)}


CHECKERS: dict[str, Callable[..., dict]] = {'openai': check_openai, 'anthropic': check_anthropic, 'openrouter': check_openrouter}


class TokenValue(BaseModel):
    model_config = ConfigDict(extra='forbid')
    token: Annotated[str, Field(min_length=20, max_length=400, pattern=r'^sk-[A-Za-z0-9_\-]+$')]
    dataPolicy: DataPolicy | None = None


class PolicyValue(BaseModel):
    model_config = ConfigDict(extra='forbid')
    dataPolicy: DataPolicy


class ActiveProvider(BaseModel):
    model_config = ConfigDict(extra='forbid')
    provider: ProviderId


def tokens_router(session: Callable, vault: TokenVault, audit: AuditLog, clock: Callable[[], datetime],
                  checkers: Mapping[str, Callable[..., dict]] = CHECKERS) -> APIRouter:
    router = APIRouter(prefix='/api/me', tags=['tokens'])

    async def allowed(current: dict = Depends(session)) -> dict:
        # The agent tools licence, or the super administrator, gives access to one's own tokens.
        require_permission(current, 'ai-tools')
        return current

    Current = Annotated[dict, Depends(allowed)]

    def described(subject: str) -> dict:
        return {'active': vault.active(subject), 'providers': [
            {'provider': info.id, 'name': info.name, 'company': info.company, 'noBitmap': info.no_bitmap, **vault.status(subject, info.id)}
            for info in PROVIDERS.values()]}

    @router.get('/providers')
    async def providers(current: Current):
        return await run_in_threadpool(described, current['subject'])

    @router.put('/providers/active')
    async def activate(body: ActiveProvider, current: Current):
        await run_in_threadpool(vault.choose, current['subject'], body.provider)
        await run_in_threadpool(audit.record, current['subject'], current['subject'], 'choose-provider', {'provider': body.provider}, clock())
        return await run_in_threadpool(described, current['subject'])

    @router.get('/tokens/{provider}')
    async def status(provider: ProviderId, current: Current):
        return {'provider': provider, **await run_in_threadpool(vault.status, current['subject'], provider)}

    @router.put('/tokens/{provider}')
    async def store(provider: ProviderId, body: TokenValue, current: Current):
        if not PROVIDERS[provider].token.fullmatch(body.token):
            raise IdentityError(422, PROVIDERS[provider].token_help)
        if body.dataPolicy and not PROVIDERS[provider].data_policy:
            raise IdentityError(422, 'This provider has no data option to choose')
        now = clock()
        await run_in_threadpool(vault.put, current['subject'], provider, body.token, now, body.dataPolicy)
        saved = await run_in_threadpool(vault.status, current['subject'], provider)
        chosen = {'dataPolicy': saved['dataPolicy']} if 'dataPolicy' in saved else {}
        await run_in_threadpool(audit.record, current['subject'], current['subject'], 'set-token', {'provider': provider, **chosen}, now)
        return {'provider': provider, **saved}

    @router.put('/tokens/{provider}/data-policy')
    async def choose_policy(provider: ProviderId, body: PolicyValue, current: Current):
        await run_in_threadpool(vault.set_policy, current['subject'], provider, body.dataPolicy)
        await run_in_threadpool(audit.record, current['subject'], current['subject'], 'set-data-policy', {'provider': provider, 'dataPolicy': body.dataPolicy}, clock())
        return await run_in_threadpool(described, current['subject'])

    @router.delete('/tokens/{provider}', status_code=204)
    async def remove(provider: ProviderId, current: Current):
        await run_in_threadpool(vault.delete, current['subject'], provider)
        await run_in_threadpool(audit.record, current['subject'], current['subject'], 'remove-token', {'provider': provider}, clock())

    @router.post('/tokens/{provider}/test')
    async def test(provider: ProviderId, current: Current):
        token = await run_in_threadpool(vault.get, current['subject'], provider)
        if token is None:
            raise IdentityError(409, 'There is no token to test; save one first')
        policy = await run_in_threadpool(vault.policy, current['subject'], provider)
        return {'provider': provider, **await run_in_threadpool(checkers[provider], token, *([policy] if policy else []))}

    return router
