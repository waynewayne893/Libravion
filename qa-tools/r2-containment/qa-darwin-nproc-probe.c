/* Independent Darwin probe: RLIMIT_NPROC=0, threads, fork/posix_spawn,
 * proc_list return units, and kqueue NOTE_FORK. Synthetic only. */
#include <errno.h>
#include <fcntl.h>
#include <signal.h>
#include <spawn.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/event.h>
#include <sys/resource.h>
#include <sys/sysctl.h>
#include <sys/types.h>
#include <sys/wait.h>
#include <unistd.h>
#include <pthread.h>
#include <libproc.h>

extern char **environ;

static void *worker(void *arg) {
    *(int *)arg = 7;
    return NULL;
}

int main(void) {
    printf("parent_pid=%d uid=%d\n", getpid(), getuid());

    /* How many processes does this uid already have? */
    int mib[4] = {CTL_KERN, KERN_PROC, KERN_PROC_UID, getuid()};
    size_t len = 0;
    sysctl(mib, 4, NULL, &len, NULL, 0);
    printf("uid_proc_bytes=%zu approx_procs=%zu\n", len, len / sizeof(struct kinfo_proc));

    pid_t child = fork();
    if (child == 0) {
        if (setsid() < 0) {
            printf("CHILD setsid errno=%d\n", errno);
            _exit(10);
        }
        struct rlimit before;
        getrlimit(RLIMIT_NPROC, &before);
        struct rlimit zero = {0, 0};
        int set_rc = setrlimit(RLIMIT_NPROC, &zero);
        int set_err = set_rc == 0 ? 0 : errno;
        struct rlimit after = {99, 99};
        getrlimit(RLIMIT_NPROC, &after);
        printf("CHILD before=(%llu,%llu) set_rc=%d set_err=%d after=(%llu,%llu)\n",
               (unsigned long long)before.rlim_cur, (unsigned long long)before.rlim_max,
               set_rc, set_err,
               (unsigned long long)after.rlim_cur, (unsigned long long)after.rlim_max);

        int val = 0;
        pthread_t th;
        int pt = pthread_create(&th, NULL, worker, &val);
        if (pt == 0) pthread_join(th, NULL);
        printf("CHILD pthread_create=%d val=%d\n", pt, val);

        pid_t f = fork();
        int fork_err = (f == -1) ? errno : 0;
        if (f == 0) _exit(99);
        if (f > 0) waitpid(f, NULL, 0);
        printf("CHILD fork_rc=%d fork_err=%d\n", (int)f, fork_err);

        pid_t sp = -1;
        char *sargv[] = {"/usr/bin/true", NULL};
        int sp_rc = posix_spawn(&sp, "/usr/bin/true", NULL, NULL, sargv, environ);
        printf("CHILD posix_spawn_rc=%d spawned=%d\n", sp_rc, (int)sp);
        if (sp_rc == 0 && sp > 0) waitpid(sp, NULL, 0);

        struct rlimit raise = {1, 1};
        int raise_rc = setrlimit(RLIMIT_NPROC, &raise);
        printf("CHILD raise_rc=%d raise_err=%d\n", raise_rc, raise_rc == 0 ? 0 : errno);
        fflush(stdout);
        _exit(0);
    }
    int st = 0;
    waitpid(child, &st, 0);
    printf("child_status=%d\n", st);

    /* proc_listpids vs proc_listchildpids return units */
    int buf[64];
    int bytes_guess = proc_listpids(PROC_PPID_ONLY, (uint32_t)getpid(), buf, sizeof(buf));
    int count_guess = proc_listchildpids(getpid(), buf, sizeof(buf));
    printf("proc_listpids_rc=%d proc_listchildpids_rc=%d sizeof_buf=%zu\n",
           bytes_guess, count_guess, sizeof(buf));

    /* kqueue NOTE_FORK on a child that forks once */
    int kq = kqueue();
    int pfd[2];
    pipe(pfd);
    pid_t p = fork();
    if (p == 0) {
        close(pfd[0]);
        pid_t g = fork();
        if (g == 0) _exit(0);
        if (g > 0) waitpid(g, NULL, 0);
        write(pfd[1], "x", 1);
        _exit(0);
    }
    close(pfd[1]);
    struct kevent ch;
    EV_SET(&ch, p, EVFILT_PROC, EV_ADD | EV_ENABLE, NOTE_FORK | NOTE_EXEC | NOTE_EXIT, 0, NULL);
    kevent(kq, &ch, 1, NULL, 0, NULL);
    char b;
    read(pfd[0], &b, 1);
    usleep(50000);
    struct kevent ev[8];
    struct timespec zero = {0, 0};
    int n = kevent(kq, NULL, 0, ev, 8, &zero);
    printf("kqueue_n=%d\n", n);
    for (int i = 0; i < n; i++) {
        printf("  ev ident=%lu filter=%d flags=0x%x fflags=0x%x NOTE_FORK=%d NOTE_EXEC=%d NOTE_EXIT=%d\n",
               (unsigned long)ev[i].ident, ev[i].filter, ev[i].flags, ev[i].fflags,
               (ev[i].fflags & NOTE_FORK) ? 1 : 0,
               (ev[i].fflags & NOTE_EXEC) ? 1 : 0,
               (ev[i].fflags & NOTE_EXIT) ? 1 : 0);
    }
    waitpid(p, NULL, 0);
    close(kq);
    return 0;
}
