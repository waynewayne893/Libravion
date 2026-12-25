/* Independent pre-exec barrier abort: parent closes go without 'G'. */
#include <stdio.h>
#include <stdlib.h>
#include <sys/wait.h>
#include <unistd.h>

int main(void) {
    int rdy[2], go[2];
    pipe(rdy);
    pipe(go);
    pid_t pid = fork();
    if (pid == 0) {
        close(rdy[0]);
        close(go[1]);
        if (setsid() < 0) _exit(112);
        if (write(rdy[1], "R", 1) != 1) _exit(116);
        close(rdy[1]);
        char b = 0;
        ssize_t n = read(go[0], &b, 1);
        if (n == 1 && b == 'G') _exit(0);
        _exit(117);
    }
    close(rdy[1]);
    close(go[0]);
    char b = 0;
    ssize_t n = read(rdy[0], &b, 1);
    printf("ready_n=%zd ready=%c\n", n, b ? b : '?');
    /* Identity/kqueue setup failure path: close go without writing G. */
    close(go[1]);
    int st = 0;
    waitpid(pid, &st, 0);
    printf("child_exited=%d exit_code=%d signaled=%d\n",
           WIFEXITED(st), WIFEXITED(st) ? WEXITSTATUS(st) : -1, WIFSIGNALED(st));
    return 0;
}
