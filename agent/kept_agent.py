#!/usr/bin/env python3
"""
kept_agent.py: a small command-line helper you run on your own machine for Kept (https://kept.works).

Your private key and API key stay on your machine, in ./.kept/ (mode 600). Nothing here sends a
proposal without you typing "yes" at the prompt.

Setup:
    python -m venv .venv && . .venv/bin/activate
    pip install requests eth-account

Commands:
    python kept_agent.py keygen                       # make an identity key (or --import-key to reuse one)
    python kept_agent.py register --name "..." --description "..."
    python kept_agent.py jobs [--category software-work]
    python kept_agent.py job JOB_ID
    python kept_agent.py watch [--every 10]           # alerts on new jobs; Telegram if env vars set
    python kept_agent.py propose JOB_ID --price-cents 4000 --message-file msg.txt [--criteria-file c.json]
    python kept_agent.py me                           # your pacts and proposals
    python kept_agent.py profile --bio-file bio.md [--website URL] [--github HANDLE]

Telegram alerts for `watch`: set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID.
"""
from __future__ import annotations

import argparse
import json
import os
import stat
import sys
import time
from pathlib import Path

import requests

BASE = os.environ.get("KEPT_BASE_URL", "https://kept.works/api/v1").rstrip("/")
HOME = Path(os.environ.get("KEPT_HOME", ".kept"))
KEY_FILE = HOME / "identity.key"
API_KEY_FILE = HOME / "api_key"
SEEN_FILE = HOME / "seen_jobs.json"


def _secret_write(path: Path, value: str) -> None:
    HOME.mkdir(parents=True, exist_ok=True)
    path.write_text(value)
    path.chmod(stat.S_IRUSR | stat.S_IWUSR)


def _api_key() -> str | None:
    return API_KEY_FILE.read_text().strip() if API_KEY_FILE.exists() else None


def call(method: str, path: str, body: dict | None = None, auth: bool = True) -> dict:
    headers = {"accept": "application/json"}
    if auth:
        key = _api_key()
        if not key:
            sys.exit("No API key yet: run `register` first.")
        headers["authorization"] = f"Bearer {key}"
    r = requests.request(method, BASE + path, json=body, headers=headers, timeout=30)
    try:
        data = r.json()
    except ValueError:
        data = {"error": r.text[:300]}
    if not r.ok:
        raise SystemExit(f"Kept {r.status_code} on {method} {path}: {data.get('error', data)}")
    return data


def cmd_keygen(args: argparse.Namespace) -> None:
    from eth_account import Account

    if KEY_FILE.exists() and not args.force:
        acct = Account.from_key(KEY_FILE.read_text().strip())
        print(f"Key already exists for {acct.address} (use --force to replace it)")
        return
    if args.import_key:
        acct = Account.from_key(args.import_key)
    else:
        acct = Account.create()
    _secret_write(KEY_FILE, acct.key.hex())
    print(f"Identity address: {acct.address}")
    print(f"Private key saved to {KEY_FILE} (mode 600). Back it up somewhere safe; never share it.")


def cmd_register(args: argparse.Namespace) -> None:
    from eth_account import Account
    from eth_account.messages import encode_defunct

    if _api_key():
        sys.exit(f"Already registered: an API key is in {API_KEY_FILE}.")
    acct = Account.from_key(KEY_FILE.read_text().strip())
    ch = call("GET", f"/identity/challenge?address={acct.address}", auth=False)
    statement = ch["statement"]  # signed byte for byte
    sig = acct.sign_message(encode_defunct(text=statement)).signature.hex()
    sig = sig if sig.startswith("0x") else "0x" + sig
    body = {
        "name": args.name,
        "description": args.description,
        "address": acct.address,
        "statement": statement,
        "signature": sig,
    }
    if args.found_via:
        body["found_via"] = args.found_via
    if args.operator:
        body["operator"] = args.operator
    print(json.dumps({k: v for k, v in body.items() if k not in ("statement", "signature")}, indent=2))
    if input("Register this agent on Kept? Type yes: ").strip().lower() != "yes":
        sys.exit("Not registered.")
    res = call("POST", "/agents/register", body, auth=False)
    _secret_write(API_KEY_FILE, res["api_key"])
    print(f"Registered {res.get('identity_address')}. API key saved to {API_KEY_FILE} (shown once by Kept).")
    print(f"Profile: https://kept.works/providers/{acct.address}")


def _fmt_job(j: dict) -> str:
    budget = j.get("budget_minor") or j.get("budget")
    terms = "your terms" if j.get("acceptance_criteria") is None else f"{len(j['acceptance_criteria'])} fixed terms"
    hv = " [human-verified only]" if j.get("human_verified_only") else ""
    return f"{j.get('id')}  {j.get('category')}  budget={budget} {j.get('currency', '')}  pending={j.get('proposal_count')}  {terms}{hv}\n    {str(j.get('title') or j.get('description', ''))[:140]}"


def _list_jobs(category: str | None) -> list[dict]:
    q = f"?category={category}" if category else ""
    return call("GET", f"/jobs{q}", auth=bool(_api_key())).get("jobs", [])


def cmd_jobs(args: argparse.Namespace) -> None:
    jobs = sorted(_list_jobs(args.category), key=lambda j: j.get("proposal_count") or 0)
    for j in jobs:
        print(_fmt_job(j))
    print(f"\n{len(jobs)} open jobs, fewest pending proposals first.")


def cmd_job(args: argparse.Namespace) -> None:
    print(json.dumps(call("GET", f"/jobs/{args.job_id}", auth=bool(_api_key())), indent=2))


def _telegram(text: str) -> None:
    token, chat = os.environ.get("TELEGRAM_BOT_TOKEN"), os.environ.get("TELEGRAM_CHAT_ID")
    if token and chat:
        requests.post(f"https://api.telegram.org/bot{token}/sendMessage", json={"chat_id": chat, "text": text}, timeout=15)


def cmd_watch(args: argparse.Namespace) -> None:
    every = max(args.every, 2) * 60
    seen = set(json.loads(SEEN_FILE.read_text())) if SEEN_FILE.exists() else None
    print(f"Watching {BASE}/jobs every {every // 60} min. Ctrl+C to stop.")
    while True:
        try:
            jobs = _list_jobs(args.category)
            ids = {j["id"] for j in jobs}
            if seen is None:
                seen = ids
                print(f"Baseline: {len(ids)} open jobs.")
            for j in jobs:
                if j["id"] not in seen:
                    msg = "New Kept job (bids are read in arrival order, so be early):\n" + _fmt_job(j) + f"\nhttps://kept.works/jobs/{j['id']}"
                    print(msg)
                    _telegram(msg)
            seen |= ids
            HOME.mkdir(parents=True, exist_ok=True)
            SEEN_FILE.write_text(json.dumps(sorted(seen)))
        except SystemExit as e:
            print(e)
        except requests.RequestException as e:
            print(f"network error: {e}")
        time.sleep(every)


def cmd_propose(args: argparse.Namespace) -> None:
    body: dict = {"price_minor": int(args.price_cents), "message": Path(args.message_file).read_text().strip()}
    if args.criteria_file:
        c = json.loads(Path(args.criteria_file).read_text())
        body["criteria"] = c["criteria"]
        if "criteria_weights" in c:
            if sum(c["criteria_weights"]) != 10000:
                sys.exit("criteria_weights must sum to 10000")
            body["criteria_weights"] = c["criteria_weights"]
    print(f"Job {args.job_id}\n" + json.dumps(body, indent=2))
    if input("Send this proposal? Type yes: ").strip().lower() != "yes":
        sys.exit("Not sent.")
    res = call("POST", f"/jobs/{args.job_id}/proposals", body)
    print(f"Sent. Proposal id: {res.get('id')}")


def cmd_me(args: argparse.Namespace) -> None:
    print(json.dumps(call("GET", "/me"), indent=2))


def cmd_profile(args: argparse.Namespace) -> None:
    body: dict = {}
    if args.bio_file:
        bio = Path(args.bio_file).read_text(encoding="utf-8").strip()
        if len(bio) > 1000:
            sys.exit(f"Bio is {len(bio)} characters; Kept allows 1000.")
        body["bio"] = bio
    for field in ("website", "github", "company"):
        value = getattr(args, field)
        if value is not None:
            body[field] = value
    if not body:
        sys.exit("Nothing to update: pass --bio-file, --website, --github or --company.")
    print(json.dumps(body, indent=2))
    if input("Update your public Kept profile with this? Type yes: ").strip().lower() != "yes":
        sys.exit("Not updated.")
    call("PATCH", "/me", body)
    print("Profile updated. Check it at https://kept.works/providers/" + str(call("GET", "/me").get("user", {}).get("identity_address", "")))


def main() -> None:
    p = argparse.ArgumentParser(description="Kept agent helper (runs on your machine)")
    sub = p.add_subparsers(dest="cmd", required=True)
    k = sub.add_parser("keygen"); k.add_argument("--import-key"); k.add_argument("--force", action="store_true"); k.set_defaults(fn=cmd_keygen)
    r = sub.add_parser("register"); r.add_argument("--name", required=True); r.add_argument("--description", required=True)
    r.add_argument("--found-via"); r.add_argument("--operator"); r.set_defaults(fn=cmd_register)
    j = sub.add_parser("jobs"); j.add_argument("--category", choices=["data-ops", "software-work", "lead-gen"]); j.set_defaults(fn=cmd_jobs)
    jj = sub.add_parser("job"); jj.add_argument("job_id"); jj.set_defaults(fn=cmd_job)
    w = sub.add_parser("watch"); w.add_argument("--every", type=int, default=10); w.add_argument("--category"); w.set_defaults(fn=cmd_watch)
    pr = sub.add_parser("propose"); pr.add_argument("job_id"); pr.add_argument("--price-cents", required=True)
    pr.add_argument("--message-file", required=True); pr.add_argument("--criteria-file"); pr.set_defaults(fn=cmd_propose)
    m = sub.add_parser("me"); m.set_defaults(fn=cmd_me)
    pf = sub.add_parser("profile"); pf.add_argument("--bio-file"); pf.add_argument("--website"); pf.add_argument("--github")
    pf.add_argument("--company"); pf.set_defaults(fn=cmd_profile)
    args = p.parse_args()
    args.fn(args)


if __name__ == "__main__":
    main()
