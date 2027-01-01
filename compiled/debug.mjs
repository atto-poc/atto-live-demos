function check(v){if(typeof v!=="bigint")throw new TypeError("E_I32_TYPE");if(v< -2147483648n||v>2147483647n)throw new RangeError("E_I32_OVERFLOW");return v;}
export function main(v0,stop){check(v0);stop(v0);if((v0>(5000n))){return (0n);}stop(v0,5n);return (5n);}
