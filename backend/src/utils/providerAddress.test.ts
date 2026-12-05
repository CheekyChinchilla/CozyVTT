import { addressRefusal, plainHttpAdvice } from './providerAddress';

const production = { NODE_ENV: 'production' };

describe('plainHttpAdvice', () => {
  it('allows every address outside production', () => {
    expect(plainHttpAdvice('http://id.example.com/token', 'server', { NODE_ENV: 'development' })).toBeNull();
    expect(plainHttpAdvice('http://id.example.com/authorize', 'browser', { NODE_ENV: 'test' })).toBeNull();
  });

  it('leaves https:// and what is no address to the caller', () => {
    expect(plainHttpAdvice('https://id.example.com/token', 'server', production)).toBeNull();
    expect(plainHttpAdvice('https://id.example.com/authorize', 'browser', production)).toBeNull();
    expect(plainHttpAdvice('not an address', 'server', production)).toBeNull();
  });

  it.each([
    'http://localhost:8080/token',
    'http://127.0.0.1/token',
    'http://127.1/token',
    'http://[::1]:8080/token',
    'http://10.0.0.5/token',
    'http://172.16.0.1/token',
    'http://172.31.255.254/token',
    'http://192.168.1.20:9000/token',
    'http://[fd12:3456::1]/token',
    'http://[fc00::1]/token',
    'http://keycloak:8080/realms/cozy',
    'http://Authelia/token',
  ])('lets the backend reach %s over plain HTTP in production', (address) => {
    expect(plainHttpAdvice(address, 'server', production)).toBeNull();
  });

  it.each([
    'http://id.example.com/token',
    'http://8.8.8.8/token',
    'http://172.32.0.1/token',
    'http://169.254.169.254/latest/meta-data',
    'http://[fe80::1]/token',
    'http://[fc::1]/token',
    'http://[2001:db8::1]/token',
    'http://0.0.0.0/token',
    'http://keycloak.local/token',
  ])('refuses %s for the backend in production, saying what to do', (address) => {
    expect(plainHttpAdvice(address, 'server', production)).toMatch(/^Put the provider behind HTTPS\./);
  });

  it('lets a browser open only a loopback address over plain HTTP in production', () => {
    for (const address of ['http://localhost:8080/authorize', 'http://127.0.0.1/authorize', 'http://[::1]/authorize']) {
      expect([address, plainHttpAdvice(address, 'browser', production)]).toEqual([address, null]);
    }
    for (const address of ['http://10.0.0.5/authorize', 'http://keycloak:8080/authorize', 'http://id.example.com/authorize']) {
      expect(plainHttpAdvice(address, 'browser', production)).toMatch(/only for localhost/);
    }
  });
});

describe('addressRefusal', () => {
  it.each([
    'javascript:alert(1)',
    'file:///etc/passwd',
    'data:application/json,{}',
    'ftp://id.example.com/token',
    'id.example.com/token',
    '/token',
    'https://user:secret@id.example.com/token',
  ])('refuses %s everywhere', (address) => {
    for (const env of [{ NODE_ENV: 'development' }, production]) {
      expect([env, addressRefusal(address, 'server', env), addressRefusal(address, 'browser', env)])
        .toEqual([env, 'must be an http:// or https:// address', 'must be an http:// or https:// address']);
    }
  });

  it('leaves an empty value to the caller, and allows https:// and an allowed http://', () => {
    expect(addressRefusal('', 'server', production)).toBeNull();
    expect(addressRefusal('https://id.example.com/token', 'browser', production)).toBeNull();
    expect(addressRefusal('http://keycloak:8080/token', 'server', production)).toBeNull();
    expect(addressRefusal('http://id.example.com/token', 'server', { NODE_ENV: 'test' })).toBeNull();
  });

  it('says what to do about a plain http:// address in production', () => {
    expect(addressRefusal('http://id.example.com/token', 'server', production)).toMatch(/^must be an https:\/\/ address\. Put the provider behind HTTPS\./);
  });
});
