"""Which AI plans your sets, and its API key.

Claude is asked through Anthropic's own library (plan.py). Every other service here speaks the same "chat completions"
language, so one small client covers them all, including a service you name yourself or a model running on this Mac.
The key lives in the Mac's Keychain and is never written to a file or put on a command line.
"""
import http.client
import json
import os
import re
import subprocess
import urllib.error
import urllib.request
from pathlib import Path
from urllib.parse import urlsplit

from .places import DATA

SERVICE = os.environ.get("PHRASE_PILOT_KEYCHAIN", "Phrase Pilot Claude key")  # another name for testing
# which service and model; no secrets
CHOICE = Path(os.environ.get("PHRASE_PILOT_AI", DATA / "results/ai.json"))

# id: name, address, how its keys start, where to make one. Addresses checked December 2026.
PROVIDERS = {
    "anthropic": ("Claude", None, ("sk-ant-",), "https://platform.claude.com/settings/keys"),
    "openai": ("OpenAI", "https://api.openai.com/v1", ("sk-proj-", "sk-svcacct-", "sk-admin-"), "https://platform.openai.com/api-keys"),
    "google": ("Google Gemini", "https://generativelanguage.googleapis.com/v1beta/openai", ("AIza",), "https://aistudio.google.com/apikey"),
    "openrouter": ("OpenRouter", "https://openrouter.ai/api/v1", ("sk-or-",), "https://openrouter.ai/keys"),
    "xai": ("xAI Grok", "https://api.x.ai/v1", ("xai-",), "https://console.x.ai"),
    "groq": ("Groq", "https://api.groq.com/openai/v1", ("gsk_",), "https://console.groq.com/keys"),
    "mistral": ("Mistral", "https://api.mistral.ai/v1", (), "https://console.mistral.ai/api-keys"),
    "deepseek": ("DeepSeek", "https://api.deepseek.com", (), "https://platform.deepseek.com/api_keys"),
    "other": ("Another service", None, (), None),
}
# models that make pictures, sound or numbers rather than text
NOT_TEXT = re.compile(r"embed|whisper|tts|audio|speech|voice|transcri|realtime|image|imagen|banana|dall-e|sora|veo|video|lyria|"
                      r"moderation|guard|safety|ocr|rerank|aqa|robotics|computer-use|babbage|davinci|instruct-0914|:batch", re.I)
ROOM = 60_000  # tokens; a library of about 1,800 songs is 40,000 or so


def providers():
    return [{"id": i, "name": n, "starts": list(s), "keys": k} for i, (n, _, s, k) in PROVIDERS.items()]


def _where(provider):
    return "-s", SERVICE, "-a", "claude" if provider == "anthropic" else provider


def _key(provider):
    r = subprocess.run(["/usr/bin/security", "find-generic-password", *_where(provider), "-w"], capture_output=True, text=True)
    return r.stdout.strip() if r.returncode == 0 else ""


def _forget(provider):
    subprocess.run(["/usr/bin/security", "delete-generic-password", *_where(provider)], capture_output=True)
    if _key(provider):
        raise ValueError("The Mac’s Keychain didn’t remove the key.")


def load():
    """{"provider", "name", "model", "base", "key"} for the connected service, or None."""
    from .plan import MODEL
    try:
        c = json.loads(CHOICE.read_text())
    except (OSError, ValueError):  # connected before other services were possible, or never
        c = {"provider": "anthropic"}
    provider = c.get("provider")
    if provider not in PROVIDERS:
        return None
    key, base = _key(provider), c.get("base") or PROVIDERS[provider][1]
    if not key and not (provider == "other" and _on_this_mac(base)):
        return None
    name = urlsplit(base).netloc if provider == "other" else PROVIDERS[provider][0]
    return {"provider": provider, "name": name, "model": MODEL if provider == "anthropic" else c["model"], "base": base, "key": key}


def connected():
    """The same without the key, for the screen."""
    c = load()
    return c and {k: c[k] for k in ("provider", "name", "model")}


def _on_this_mac(base):
    return urlsplit(base or "").hostname in ("localhost", "127.0.0.1", "::1")


def _tidy(provider, key, base):
    """The checked key and address."""
    if provider not in PROVIDERS:
        raise ValueError("Choose a service first.")
    key, name, now = key.strip(), PROVIDERS[provider][0], load()
    if now and now["provider"] == provider and not key:  # only the model changes: the saved key, for its own address
        if not (base or "").strip():
            base = now["base"]
        if base == now["base"] or provider != "other":
            key = now["key"]
    if provider == "other":
        base = re.sub(r"/(chat/completions|models)?/*$", "", (base or "").strip())
        parts = urlsplit(base)
        if not parts.hostname or parts.username or parts.query or not (
                parts.scheme == "https" or (parts.scheme == "http" and _on_this_mac(base))):
            raise ValueError("The address should start with https://, for example https://api.example.com/v1. "
                             "http:// only works for a model on this Mac.")
    else:
        base = PROVIDERS[provider][1]
    if not key and provider == "other" and _on_this_mac(base):
        return "", base
    if not re.fullmatch(r"[A-Za-z0-9_.:/+=~-]{8,400}", key):
        raise ValueError("That doesn’t look like an API key. Copy the whole key and nothing else.")
    for other, (theirs, _, starts, _) in PROVIDERS.items():  # so a key is never sent to the wrong company
        if other != provider != "other" and key.startswith(starts or ("\0",)):
            raise ValueError(f"That looks like a key for {theirs}, not {name}.")
    if provider == "anthropic" and not key.startswith("sk-ant-"):
        raise ValueError("That doesn’t look like a Claude API key. It should start with sk-ant-.")
    return key, base


def check(provider, key, base=None):
    """Tries the key with a free request. Returns the models to choose from; none for Claude, where the model is set."""
    key, base = _tidy(provider, key, base)
    if provider == "anthropic":
        from . import plan
        with plan.plain_errors():
            plan.client(key).models.retrieve(plan.MODEL)
        return []
    link = {"provider": provider, "name": PROVIDERS[provider][0] if provider != "other" else urlsplit(base).netloc, "base": base, "key": key}
    if provider == "openrouter":  # its model list is public, so it says nothing about the key
        _get(link, "/key")
    said = _get(link, "/models")
    rows = said.get("data") if isinstance(said, dict) else said
    out = []
    for m in rows if isinstance(rows, list) else []:
        if not isinstance(m, dict) or not isinstance(m.get("id"), str) or NOT_TEXT.search(m["id"]):
            continue
        room = m.get("context_length") or m.get("context_window") or m.get("max_context_length")
        if (isinstance(room, int) and room < ROOM) or (m.get("capabilities") or {}).get("completion_chat") is False:
            continue
        price = m.get("pricing") if isinstance(m.get("pricing"), dict) else {}
        try:
            price = [round(float(price[k]) * 1e6, 2) for k in ("prompt", "completion")]
        except (KeyError, TypeError, ValueError):
            price = None
        ident = m["id"].removeprefix("models/")
        out.append({"id": ident, "name": m.get("name") or m.get("display_name") or ident, "price": price if price and min(price) >= 0 else None,
                    "made": m["created"] if isinstance(m.get("created"), int) else 0})
    out = sorted({m["id"]: m for m in out}.values(), key=lambda m: (-m["made"], m["id"]))
    if not out:
        raise ValueError(f"{link['name']} accepted the key but listed no models that can plan a set.")
    return [{k: m[k] for k in ("id", "name", "price")} for m in out]


def save(provider, key, base=None, model=""):
    """Checks the key again, keeps it, and forgets the one it replaces."""
    models = check(provider, key, base)
    key, base = _tidy(provider, key, base)
    if provider != "anthropic" and model not in {m["id"] for m in models}:
        raise ValueError("Choose a model first.")
    if key:  # through stdin, because other programs can read command lines
        service, account = _where(provider)[1::2]
        r = subprocess.run(["/usr/bin/security", "-i"], text=True, capture_output=True,
                           input=f'add-generic-password -U -s "{service}" -a {account} -w "{key}"\n')
        if r.returncode or _key(provider) != key:
            raise ValueError("The key works, but the Mac’s Keychain didn’t save it.")
    CHOICE.parent.mkdir(parents=True, exist_ok=True)
    tmp = CHOICE.with_suffix(".tmp")
    tmp.write_text(json.dumps({"provider": provider, "model": model, "base": base if provider == "other" else None}))
    tmp.replace(CHOICE)
    for old in PROVIDERS:
        if old != provider or not key:
            _forget(old)
    return connected()


def remove():
    for provider in PROVIDERS:
        _forget(provider)
    CHOICE.unlink(missing_ok=True)


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """A redirect would carry the key to another address."""
    def redirect_request(self, *_):
        return None


def _open(link, path, body=None, timeout=30):
    headers = {"Content-Type": "application/json", "User-Agent": "PhrasePilot"}
    if link["key"]:
        headers["Authorization"] = "Bearer " + link["key"]
    # `_tidy` lets only https:// addresses through, and http:// ones on this Mac
    r = urllib.request.Request(link["base"] + path, headers=headers, data=json.dumps(body).encode() if body is not None else None)  # noqa: S310
    import ssl

    import truststore  # the Mac's own certificates: Python from python.org and the installed app have none of their own
    secure = urllib.request.HTTPSHandler(context=truststore.SSLContext(ssl.PROTOCOL_TLS_CLIENT))
    direct = [urllib.request.ProxyHandler({})] if _on_this_mac(link["base"]) else []  # a model on this Mac is never reached through a proxy
    return urllib.request.build_opener(_NoRedirect, secure, *direct).open(r, timeout=timeout)


def _said(body):
    """The message inside an error, whichever way the service wraps it."""
    try:
        d = json.loads(body)
    except ValueError:
        return ""
    for _ in range(4):
        if isinstance(d, list) and d:
            d = d[0]
        elif isinstance(d, dict):
            d = d.get("error") or d.get("message") or d.get("detail") or ""
    return " ".join(d.split())[:300] if isinstance(d, str) else ""


def _explain(name, status, text, key=""):
    low = text.lower()
    if key:
        text = text.replace(key, "your key")
    if status in (401, 403) or (status == 400 and "api key" in low):
        return f"{name} didn’t accept that API key. Check it, or make a new one." if status != 403 else \
            f"{name} says this key isn’t allowed to do that{': ' + text if text else '.'}"
    if status == 402 or "quota" in low or "billing" in low or "credit" in low or "balance" in low:
        return f"Your {name} account seems to be out of credit or over its quota. Check billing there."
    if status == 413 or ("context" in low and ("length" in low or "window" in low)) or "too many tokens" in low or "too large" in low:
        return "Your library is too long for that model or your plan there. Choose a model with a larger context window."
    if status == 429:
        return f"You’ve hit {name}’s limit for now. Wait a minute and try again."
    if status >= 500:
        return f"{name} is busy or having trouble. Try again in a minute."
    if 300 <= status < 400:
        return f"{name} sent the request to a different address, so it was stopped. Check the address."
    return f"{name} couldn’t take the request: {text or f'error {status}'}"


def _reach(link, *args, **kw):
    try:
        return _open(link, *args, **kw)
    except urllib.error.HTTPError:
        raise
    except (OSError, http.client.HTTPException) as e:
        hint = "Is it running?" if _on_this_mac(link["base"]) else "Check your internet connection."
        raise ValueError(f"Couldn’t reach {link['name']}. {hint}") from e


def _get(link, path):
    try:
        with _reach(link, path) as r:
            return json.loads(r.read())
    except urllib.error.HTTPError as e:
        raise ValueError(_explain(link["name"], e.code, _said(e.read()), link["key"])) from None
    except ValueError as e:
        if isinstance(e, json.JSONDecodeError):
            raise ValueError(f"{link['name']} didn’t answer like an AI service. Check the address.") from None
        raise


def chat(link, system, message, schema):
    """(answer as a dict, dollars or None, tokens or None) from any chat-completions service."""
    shape = ("\n\nAnswer with one JSON object and nothing else, matching this JSON Schema:\n" + json.dumps(schema))
    body = {"model": link["model"], "stream": True,
            "messages": [{"role": "system", "content": system + shape}, {"role": "user", "content": message}]}
    if link["provider"] == "openai":
        body["store"] = False
    strict = {"response_format": {"type": "json_schema", "json_schema": {"name": "set", "strict": True, "schema": schema}},
              "stream_options": {"include_usage": True}}
    # not every service knows every option, and a refused request costs nothing, so ask again more simply
    tries = [strict, {"response_format": {"type": "json_object"}, "stream_options": strict["stream_options"]}, {}]
    for n, extra in enumerate(tries):
        try:
            with _reach(link, "/chat/completions", {**body, **extra}, timeout=300) as r:
                text, why, usage = _listen(link["name"], r)
            break
        except urllib.error.HTTPError as e:
            said = _said(e.read())
            unsure = e.code in (400, 404, 422) and re.search(r"response_format|json|schema|stream_options|structured|support|unknown|param", said, re.I)
            if not unsure or "api key" in said.lower() or n == len(tries) - 1:
                raise ValueError(_explain(link["name"], e.code, said, link["key"])) from None
        except (OSError, http.client.HTTPException):
            raise ValueError(f"The connection to {link['name']} dropped before the answer was finished. Try again.") from None
    if why == "refused":
        raise ValueError(f"{link['name']} declined that request. Try wording it differently.")
    if why == "length":
        raise ValueError("The answer was cut off. Ask for a shorter set, or choose a model that can write longer answers.")
    text = re.sub(r"<think>.*?</think>", "", text, flags=re.S)
    try:
        answer = json.loads(text[text.index("{"):text.rindex("}") + 1])
    except ValueError:
        raise ValueError(f"{link['model']} didn’t answer in a form Phrase Pilot can use. Try again, or choose another model.") from None
    cost, tokens = usage.get("cost"), usage.get("total_tokens")
    return answer, cost if isinstance(cost, (int, float)) else None, tokens if isinstance(tokens, int) else None


def _listen(name, r):
    """(text, "refused"/"length"/None, usage) from a streamed answer, or a plain one if the service doesn't stream."""
    text, why, usage, ended = [], None, {}, False

    def take(d):
        nonlocal why, usage, ended
        if d.get("error"):
            raise ValueError(_explain(name, 500 if not isinstance(d["error"], dict) or not isinstance(d["error"].get("code"), int)
                                      else d["error"]["code"], _said(json.dumps(d))))
        usage = d.get("usage") or usage
        for c in d.get("choices") or []:
            part = c.get("delta") or c.get("message") or {}
            if isinstance(part.get("content"), str):
                text.append(part["content"])
            end = c.get("finish_reason")
            ended = ended or bool(end)
            if part.get("refusal") or end == "content_filter":
                why = "refused"
            elif end == "length":
                why = why or "length"

    if "event-stream" in (r.headers.get("content-type") or ""):
        for line in r:
            line = line.decode("utf-8", "replace").strip()
            if line == "data: [DONE]":
                ended = True
            elif line.startswith("data:"):
                try:
                    d = json.loads(line[5:])
                except ValueError:
                    continue
                take(d)
        if not ended:  # it stopped without saying why
            why = why or "length"
    else:
        try:
            take(json.loads(r.read()))
        except json.JSONDecodeError:
            pass
    return "".join(text), why, usage
