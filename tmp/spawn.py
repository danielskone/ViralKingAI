# Temporary: start two hand-made script jobs on the deployed worker (no files, just job ids).
import modal
W = modal.Cls.from_name("viralking-ai", "ScriptWriter")
for j in ["66ece6eb-17da-4011-b96d-7ea24656ecc9", "0ed07eb9-f7e8-4a42-be48-aff131b0287d"]:
    W().run.spawn(j)
print("spawned 2 jobs", flush=True)
