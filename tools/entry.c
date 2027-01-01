#include <stdint.h>
#include <stdio.h>
extern int atto_entry(int64_t *);
int main(void) {
    int64_t result = 0;
    if (atto_entry(&result) != 0) return 1;
    printf("%lld\n", (long long)result);
    return 0;
}
