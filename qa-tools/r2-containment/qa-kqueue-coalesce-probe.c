/* Independent probe: rapid forks, posix_spawn, and kqueue coalescing/loss. */
#include <errno.h>
#include <fcntl.h>
#include <spawn.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/event.h>
#include <sys/wait.h>
#include <unistd.h>
#include <libproc.h>

extern char **environ;

static void drain(int kq, const char *label) {
    struct kevent ev[16];
    struct timespec zero = {0, 0};
    int n = kevent(kq, NULL, 0, ev, 16, &zero);
    printf("%s n=%d\n", label, n);
    for (int i = 0; i < n; i++) {
        printf("  ident=%lu fflags=0x%x FORK=%d EXEC=%d EXIT=%d\n",
               (unsigned long)ev[i].ident, ev[i].fflags,
               (ev[i].fflags & NOTE_FORK) ? 1 : 0,
               (ev[i].fflags & NOTE_EXEC) ? 1 : 0,
               (ev[i].fflags & NOTE_EXIT) ? 1 : 0);
    }
}

int main(void) {
    int kq = kqueue();
    int pfd[2];
    pipe(pfd);
    pid_t p = fork();
    if (p == 0) {
        close(pfd[0]);
        for (int i = 0; i < 32; i++) {
            pid_t g = fork();
            if (g == 0) _exit(0);
            if (g > 0) waitpid(g, NULL, 0);
        }
        pid_t sp = -1;
        char *sargv[] = {"/usr/bin/true", NULL};
        posix_spawn(&sp, "/usr/bin/true", NULL, NULL, sargv, environ);
        if (sp > 0) waitpid(sp, NULL, 0);
        write(pfd[1], "x", 1);
        usleep(20000);
        _exit(0);
    }
    close(pfd[1]);
    struct kevent ch;
    EV_SET(&ch, p, EVFILT_PROC, EV_ADD | EV_ENABLE,
           NOTE_FORK | NOTE_EXEC | NOTE_EXIT | NOTE_EXITSTATUS, 0, NULL);
    if (kevent(kq, &ch, 1, NULL, 0, NULL) < 0) {
        perror("kevent register");
        return 1;
    }
    char b;
    read(pfd[0], &b, 1);
    drain(kq, "after_ready");
    waitpid(p, NULL, 0);
    drain(kq, "after_reap");
    close(kq);

    /* proc_listchildpids / proc_listpgrppids return units with live children */
    int fds[2];
    pipe(fds);
    pid_t c1 = fork();
    if (c1 == 0) { close(fds[1]); char x; read(fds[0], &x, 1); _exit(0); }
    pid_t c2 = fork();
    if (c2 == 0) { close(fds[1]); char x; read(fds[0], &x, 1); _exit(0); }
    close(fds[0]);
    usleep(20000);
    int buf[32];
    int child_rc = proc_listchildpids(getpid(), buf, sizeof(buf));
    int pgrp_rc = proc_listpgrppids(getpgrp(), buf, sizeof(buf));
    int all_rc = proc_listallpids(buf, sizeof(buf));
    int legacy_rc = proc_listpids(PROC_PPID_ONLY, (uint32_t)getpid(), buf, sizeof(buf));
    printf("live_children child_rc=%d pgrp_rc=%d all_rc=%d legacy_listpids_rc=%d buf_bytes=%zu\n",
           child_rc, pgrp_rc, all_rc, legacy_rc, sizeof(buf));
    printf("child_pids:");
    int nchild = child_rc > 0 && child_rc < 32 ? child_rc : 0;
    /* also print first few slots regardless */
    for (int i = 0; i < 8; i++) printf(" %d", buf[i]);
    printf("\n");
    write(fds[1], "zz", 2);
    waitpid(c1, NULL, 0);
    waitpid(c2, NULL, 0);
    (void)nchild;
    return 0;
}
