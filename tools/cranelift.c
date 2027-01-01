#include "stop.h"
#include <stdint.h>
extern int32_t oreslang_scalar_entry(int64_t,int64_t,int64_t,int64_t,int64_t *);
int main(void) {
    int64_t result=0;
    if (oreslang_scalar_entry(0,0,0,0,&result)!=0) return 70;
    checkout_stop(result);
    return result==0 || result==5 ? (int)result : 71;
}
