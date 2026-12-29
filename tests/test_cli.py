import json
import subprocess
import sys
import tomllib
from pathlib import Path

import pytest

from orchestrator_app.__main__ import main
from orchestrator_app.agent import HELPS, OTHERWISE, answer

ROOT = Path(__file__).parents[1]


def ask(text: str) -> subprocess.CompletedProcess:
    return subprocess.run(
        [sys.executable, "-m", "orchestrator_app", "agent"],
        input=text,
        capture_output=True,
        text=True,
        cwd=ROOT,
    )


def test_running_without_arguments_shows_the_help(capsys):
    assert main([]) == 0
    assert "usage: orchestrator-app" in capsys.readouterr().out


@pytest.mark.parametrize(
    ("request_", "word"),
    [
        ("How do I put you on my Home Screen?", "Share"),
        ("Start you with the Action button", "Action button"),
        ("Can you hear a wake word while my phone is locked?", "cannot listen"),
        ("how does hands-free work", "two minutes of silence"),
        ("How do I interrupt you?", "Just speak"),
        ("There is no connection", "Tailscale"),
        ("Hello", OTHERWISE.reply[:10]),
    ],
)
def test_the_agent_answers_questions_about_the_app(request_, word):
    assert word in answer(request_).reply


def test_the_agent_protocol():
    done = ask(
        json.dumps(
            {"request": "how do I put you on my home screen", "said": "", "context": "", "confirmed": None}
        )
    )
    assert done.returncode == 0
    lines = [json.loads(line) for line in done.stdout.splitlines()]
    assert set(lines[-1]) == {"reply", "show"}


@pytest.mark.parametrize("text", ["", "[]", "{}", '{"request": 3}'])
def test_a_wrong_question_is_one_sentence_on_standard_error(text):
    done = ask(text)
    assert (done.returncode, done.stdout) == (1, "")
    assert done.stderr.count("\n") == 1


def test_answers_can_be_listened_to():
    for one in (*HELPS, OTHERWISE):
        assert len(one.reply.split()) < 40
        assert not set(one.reply) & set("*#`_[]|\n")


def test_the_entry_for_the_registry_leads_to_answers():
    [agent] = tomllib.loads((ROOT / "docs/agent.toml").read_text())["agent"]
    assert len(agent["examples"]) >= 8
    assert all(answer(example) is not OTHERWISE for example in agent["examples"])
