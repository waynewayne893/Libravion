/* Drain EVFILT_PROC only after the child has exited. */
#include <stdio.h>
#include <sys/event.h>
#include <sys/wait.h>
#include <unistd.h>
int main(void) {
    int kq = kqueue();
    pid_t p = fork();
    if (p == 0) {
        for (int i = 0; i < 16; i++) {
            pid_t g = fork();
            if (g == 0) _exit(0);
            if (g > 0) waitpid(g, NULL, 0);
        }
        _exit(0);
    }
    struct kevent ch;
    EV_SET(&ch, p, EVFILT_PROC, EV_ADD | EV_ENABLE, NOTE_FORK | NOTE_EXEC | NOTE_EXIT | NOTE_EXITSTATUS, 0, NULL);
    kevent(kq, &ch, 1, NULL, 0, NULL);
    waitpid(p, NULL, 0);
    usleep(20000);
    struct kevent ev[8];
    struct timespec zero = {0,0};
    int n = kevent(kq, NULL, 0, ev, 8, &zero);
    printf("after_exit_only n=%d\n", n);
    for (int i = 0; i < n; i++) {
        printf("  fflags=0x%x FORK=%d EXEC=%d EXIT=%d EXITSTATUS=%d\n",
               ev[i].fflags,
               (ev[i].fflags & NOTE_FORK)?1:0,
               (ev[i].fflags & NOTE_EXEC)?1:0,
               (ev[i].fflags & NOTE_EXIT)?1:0,
               (ev[i].fflags & NOTE_EXITSTATUS)?1:0);
    }
    return 0;
}
