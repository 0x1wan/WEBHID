#!/usr/bin/env python3
"""Run the shared permission experiment with isolated M2 firmware and profiles."""
import os
from pathlib import Path
import runpy
import sys

os.environ['E2_DEVICE'] = 'monsgeek-m2-v5-us'
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
runpy.run_module('automation', run_name='__main__')
