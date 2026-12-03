# Temporary: start a hand-made editor export on the deployed worker and wait for it.
import modal
f = modal.Function.from_name("viralking-ai", "render_edit")
f.remote("3d56ec0c-cac7-4a0e-9ae7-a60444e48ab9")
print("render_edit finished", flush=True)
