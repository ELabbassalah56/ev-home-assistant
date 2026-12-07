"""Start a Wyoming server module on Windows.

asyncio on Windows has no add_signal_handler, and wyoming-piper calls it.
This launcher makes that call a no-op (Ctrl+C still stops the process), then runs the module.
Usage: python run_wyoming.py wyoming_piper --uri tcp://127.0.0.1:10200 ...
"""
import asyncio
import os
import pathlib
import runpy
import site
import sys

# GPU: the NVIDIA libraries (cuBLAS, cuDNN) come from pip packages in this venv.
# Windows finds their DLLs only when their folders are on the DLL search path.
for sp in site.getsitepackages():
    for bin_dir in pathlib.Path(sp, "nvidia").glob("*/bin"):
        os.add_dll_directory(str(bin_dir))
        os.environ["PATH"] = str(bin_dir) + os.pathsep + os.environ["PATH"]

asyncio.AbstractEventLoop.add_signal_handler = lambda self, *a, **k: None
asyncio.BaseEventLoop.add_signal_handler = lambda self, *a, **k: None

module = sys.argv[1]
sys.argv = [module] + sys.argv[2:]
runpy.run_module(module, run_name="__main__", alter_sys=True)
