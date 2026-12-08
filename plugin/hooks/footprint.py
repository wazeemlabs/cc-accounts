# Prints the physical footprint, in bytes, of this script's parent process:
# the Claude Code process that ran it (refresh.ts). It is the figure
# Activity Monitor shows as Memory; resident size would count the
# Claude Code binary's pages, which every session shares. macOS only.
import ctypes
import os
import sys

RUSAGE_INFO_V2 = 2


class RusageInfoV2(ctypes.Structure):
    _fields_ = [('uuid', ctypes.c_uint8 * 16)] + [(name, ctypes.c_uint64) for name in (
        'user_time', 'system_time', 'pkg_idle_wkups', 'interrupt_wkups', 'pageins', 'wired_size',
        'resident_size', 'phys_footprint', 'proc_start_abstime', 'proc_exit_abstime',
        'child_user_time', 'child_system_time', 'child_pkg_idle_wkups', 'child_interrupt_wkups',
        'child_pageins', 'child_elapsed_abstime', 'diskio_bytesread', 'diskio_byteswritten')]


def main() -> int:
    info = RusageInfoV2()
    libproc = ctypes.CDLL('/usr/lib/libproc.dylib', use_errno=True)
    if libproc.proc_pid_rusage(os.getppid(), RUSAGE_INFO_V2, ctypes.byref(info)) != 0:
        print(f'proc_pid_rusage failed: {os.strerror(ctypes.get_errno())}', file=sys.stderr)
        return 1
    print(info.phys_footprint)
    return 0


if __name__ == '__main__':
    sys.exit(main())
