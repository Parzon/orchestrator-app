from orchestrator_app.__main__ import main


def test_running_without_arguments_shows_the_help(capsys):
    assert main([]) == 0
    assert "usage: orchestrator_app" in capsys.readouterr().out
