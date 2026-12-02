# Temporary: start 5 hand-made jobs on the deployed worker.
import modal
JOBS = ["1be5b418-a49d-4941-8f2d-f974697354ab"]
w = modal.Cls.from_name("viralking-ai", "ScriptWriter")()
for j in JOBS:
    print("spawned", j, w.run.spawn(j).object_id, flush=True)
