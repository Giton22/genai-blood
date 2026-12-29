"""Whole runs of the library against a pretended service on this computer: curl, streams, tools, errors and large requests.
Needs Python 3 and Blood. Uses a free port, and no key or service."""
import json
import pathlib
import subprocess
import sys

import service

ROOT = pathlib.Path(__file__).resolve().parents[2]
problems = []


def check(case, fine, what):
    print(("ok   " if fine else "BAD  ") + f"{case}: {what}")
    if not fine:
        problems.append(case)


port = service.start()
program = ROOT / ".blood" / ("whole-runs.exe" if sys.platform == "win32" else "whole-runs")
subprocess.run(["blood", "build", "whole_runs.main", "-o", str(program)], cwd=ROOT, check=True)
ended = subprocess.run([str(program), f"http://127.0.0.1:{port}"], capture_output=True, text=True, timeout=300, encoding="utf-8")
runs = {each["case"]: each for each in map(json.loads, ended.stdout.splitlines())}
sent = {}
for request in service.Service.seen:
    sent.setdefault(request["case"], []).append(request)
if ended.returncode or len(runs) != 16:
    sys.exit(f"The program stopped with {ended.returncode} after {len(runs)} runs.\n{ended.stderr}")

for case, held in [("think", '"reasoning_content":"PLAIN-THOUGHT"'), ("router", "ROUTER-BLOB"), ("claude", "CLAUDE-SIGNATURE"),
                   ("responses", "OPENAI-BLOB"), ("gemini", "R0VNSU5J")]:
    run, requests = runs[case], sent[case]
    check(case, run["steps"] == 2 and run["text"] == "done" and len(requests) == 2 and held in requests[1]["body"], "the second request holds the thoughts of the first answer")
for case in ["usage", "claude", "responses", "gemini"]:
    check(case, runs[case]["cached"] == 90, "the cached tokens are told")
check("responses", '"store":false' in sent["responses"][0]["body"], "nothing is stored at the service")
run = runs["long"]
check("long", run["kind"] == "FailureKind.TooLong" and run["status"] == 400 and "8192" in run["message"] and len(sent["long"]) == 1, "a refusal tells its reason and is not repeated")
check("long", "KEY-OF" not in ended.stdout and "KEY-OF" in sent["long"][0]["headers"]["authorization"], "the key reaches the service but no error")
waited = sent["busy"][1]["at"] - sent["busy"][0]["at"] if len(sent["busy"]) == 2 else 0
check("busy", runs["busy"]["text"] == "done" and 1 <= waited < 2, f"waits as long as the service asks, here {waited:.1f} s")
run = runs["cut"]
check("cut", run["kind"] in ("FailureKind.CutOff", "FailureKind.Network") and run["kept"] == "half an ans" and run["after_output"] and len(sent["cut"]) == 1,
      "a broken answer is handed over and never asked for again")
check("length", runs["length"]["steps"] == 1 and len(sent["length"]) == 1, "a call of an answer that hit the limit does not run")
check("undone", runs["undone"]["text"] == "all of it" and not runs["undone"]["kind"], "an answer without [DONE] counts")
check("open", runs["open"]["text"] == "all of it" and not runs["open"]["kind"] and runs["open"]["ms"] < 5000, f"a service that never closes costs {runs['open']['ms']} ms")
closed = sent["silent"][0]["closed"]
check("silent", runs["silent"]["error"] == "Error.Cancelled" and closed is not None and closed < 5, f"stopping closes the connection after {closed or 99:.1f} s")
check("nowhere", runs["nowhere"]["kind"] == "FailureKind.Network", "a service that is not there is a problem of the network")
for case in ["big", "whole"]:
    check(case, runs[case]["text"] == "done" and len(sent[case][0]["body"]) > 12_000_000, f"a request of {len(sent[case][0]['body']) / 1e6:.0f} MB arrives")
sys.exit(f"Not as expected: {', '.join(problems)}" if problems else 0)
