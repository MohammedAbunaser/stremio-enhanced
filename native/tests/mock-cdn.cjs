// Private test process only. Map the fictional public hostname to the current
// fixture server without granting the application's media helper loopback access.
const http = require('node:http');
const original = http.get;
http.get = function(input, ...rest) {
    if (input instanceof URL && input.hostname === 'fixture.test' && input.port === process.env.SE_FIXTURE_PORT) {
        const local = new URL(input);
        local.hostname = '127.0.0.1';
        return original.call(this, local, ...rest);
    }
    return original.call(this, input, ...rest);
};
