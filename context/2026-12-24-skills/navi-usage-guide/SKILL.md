---
name: navi-usage-guide
description: Use when preparing or troubleshooting M9140 work on the Navi host over SSH. Check storage, the active Python environment, CUDA compatibility, and Slurm GPU allocations.
metadata:
  author: "Kenshu-0x4B"
  time: "2026/12/24 11:22"
  tags: "skill"
  editor: "Asterion Nightfall"
---

# Work on Navi

For M9140 tasks on Navi, check the current host, storage, interpreter,
and any required allocation before running a job. Use the observations
below as a baseline from 2026-12-24 at 11:19 Beijing time. The original
source note was named `2026-12-24-m9140-navi-conversation.md`.

## Choose a working directory

Connect with `ssh navi` as `wuyu`. Check the physical path and available
space from the remote shell.

```bash
cd ~/data
pwd -P
df -h ~ ~/data /media/lenovo/sdb1/linhan/navi
```

| Location | Path | Free space at the time of the check | Access |
| --- | --- | --- | --- |
| Working directory | `~/data` → `/media/lenovo/sdb3/wuyu` | About 1.53 TiB | Read and write |
| Home directory | `/home/wuyu` | About 83 GiB on the system disk | Read and write |
| Navi platform | `/media/lenovo/sdb1/linhan/navi` | About 36 GiB | Read-only for `wuyu` |

Keep project files and large outputs on the data disk. In the SSH session we checked, Hugging Face Hub and PyTorch Hub defaulted to `~/.cache/huggingface/hub` and `~/.cache/torch/hub` on the system disk. Check the cache paths and free space before downloading files.

## Select the Python interpreter

For M9140 work on Navi, Pthahnix has authorized agents to create Miniforge3
environments and install required packages in the target environment
without asking again. Check the interpreter in the same shell that will
run the job. Non-interactive SSH sessions used system Python during the
check, so use an explicit interpreter path in batch jobs.

| Environment | Python | Interpreter |
| --- | --- | --- |
| System | 3.12.3 | `/usr/bin/python` |
| Miniforge3 base | 3.13.13 | `~/data/miniforge3/bin/python` |
| Miniforge3 py314 | 3.14.11 | `~/data/miniforge3/envs/py314/bin/python` |

In `py314`, PyTorch `2.15.0+cu132` and Transformers `5.27.1` imported successfully. PyTorch reported CUDA `13.2` and detected the GPUs. The system path `/usr/local/cuda` points to CUDA Toolkit `12.8`. Check version compatibility before compiling extensions.

```bash
~/data/miniforge3/envs/py314/bin/python -c 'import torch, transformers; print(torch.__version__, transformers.__version__, torch.version.cuda, torch.cuda.is_available())'
/usr/local/cuda/bin/nvcc --version
```

## Check the GPU allocation

- Ubuntu 24.04.5 LTS (x86_64) runs on two Xeon Platinum 8558 processors with 96 cores and 192 threads in total. The OS reports about 504 GiB of RAM.
- Navi has eight NVIDIA A100 PCIe GPUs with 80 GiB of memory each. The driver version is `595.112.07`. Size single-GPU jobs for one card’s memory.
- Slurm lists eight GPUs in the `compute` partition. During the check, Slurm reported `idle` while a GPU was active. Compare scheduler state with actual utilization. Use only the GPUs assigned to your job.

```bash
sinfo -p compute -o "%P %G %t"
squeue --me -o "%.18i %.9P %.8T %.20R"
nvidia-smi --query-gpu=index,memory.free,utilization.gpu --format=csv
```

If the scheduler reports an idle node while a GPU is busy, confirm the
job allocation and visible devices inside the job before starting work.

## Check network assumptions

A service was listening on port `7890`, previously listed as the VPN port.
The non-interactive SSH session had no standard proxy environment variables
set. The proxy protocol and external connectivity were unverified. If a task
needs a download, check access to the intended source from the job environment.
