// Compiled into the synthetic debug executable only. The parent controls stdin.
#include <stdio.h>
#include <stdint.h>
#include <stdlib.h>
static void checkout_stop(int64_t fee) {
    if (getenv("ATTO_DEMO_PROBE") == NULL) return;
    fprintf(stderr,"CHECKOUT %lld\n",(long long)fee);
    fflush(stderr);
    (void)getchar();
}
