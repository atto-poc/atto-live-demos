#include "stop.h"
extern int atto_mini_eval(int64_t *);
int main(void){
    int64_t fee=0;
    if(atto_mini_eval(&fee)!=0)return 70;
    checkout_stop(fee);
    return fee==0 || fee==5 ? (int)fee : 71;
}
