# Signing In Through an Identity Provider

CozyVTT can let people sign in through an OpenID Connect provider you already run, such as Authentik, Authelia or Keycloak, beside the email and password it always has or instead of it.

It starts off. First-run setup always makes the administrator with a password.

## Set it up

1. Make sure `APP_URL` (or `CORS_ORIGIN`) in `.env` is the address people open CozyVTT at.
2. In **Admin → Settings → Sign-in**, turn on **OpenID Connect**. The page shows the **Redirect URI**.
3. At your provider, make a confidential client for the authorization code flow with that redirect URI. Leave its client authentication at the provider's default: CozyVTT sends the client secret by HTTP Basic (`client_secret_basic`), unless the provider's discovery document lists only the request body (`client_secret_post`). It reads that list from the discovery document at the issuer URL even when every endpoint is filled in; a provider with no discovery document gets HTTP Basic, so allow that method there.
4. Back in CozyVTT, enter the **Issuer URL** and press **Autopopulate**, then enter the **Client ID** and **Client secret**.
5. Save. The sign-in page now shows the button.

Saving asks for your password, since whoever chooses the provider decides who can sign in.

### The provider's addresses need HTTPS

Over plain `http://`, passwords typed at the provider and the client secret cross the network readable. So CozyVTT accepts an `http://` address for the provider only where the traffic stays on your own machine or network:

| Address | Plain `http://` allowed |
|---|---|
| Issuer URL, token, userinfo and JWKS endpoints (CozyVTT's server opens these) | When the host is this machine (`localhost`, `127.0.0.1`), a private network address (`10.x.x.x`, `172.16.x.x` to `172.31.x.x`, `192.168.x.x`), or a name with no dot in it, such as a Docker service called `keycloak` |
| Authorization endpoint (each person's browser opens this) | Only `localhost` or `127.0.0.1` |

Everything else must start with `https://`. If saving or **Autopopulate** says an address "must be an https:// address", put the provider behind HTTPS (a reverse proxy with a certificate), or have the backend reach it by its Docker service name on the same network, as the next section describes. The same rule applies to the `OIDC_*` variables in `.env`: one that breaks it is ignored, and the backend's log says which.

### The provider needs one address that works for everyone

Two things open the provider's addresses. CozyVTT's backend, inside its Docker container, reads the discovery document, the keys and the tokens from the **Issuer URL**. Each person's browser is sent to the authorization endpoint, which the provider names in that same discovery document. So the **Issuer URL** must reach the provider from inside the backend container and from people's browsers alike. The provider's public `https://` address, such as `https://auth.example.com`, is usually that address.

| What you see | Why |
|---|---|
| **Autopopulate** says "That address did not answer with a discovery document. The server log says why.", and the log (`docker compose logs backend`) shows `fetch failed (connect ECONNREFUSED 127.0.0.1:...)` | The address names `localhost` or `127.0.0.1`. Inside the container, that is the container itself, not your server. |
| The same, with `fetch failed (getaddrinfo ENOTFOUND auth.example.com)` | The container cannot look the name up. A name that only your server's `/etc/hosts` file or your router knows is not seen inside the container (see below). |
| **Autopopulate** works, but the provider's button on the sign-in page ends on a browser page saying the site cannot be reached | The address works for the backend but not for the browser, such as a Docker service name like `keycloak`. Use the public address. |

If the provider's name resolves only on your own network, tell the backend container where it is, in `docker-compose.override.yml`, a file of your own next to `docker-compose.yml` that Docker Compose reads on top of it and `git pull` never touches. First check whether you have one:

```bash
ls docker-compose.override.yml
```

If it says `No such file or directory`, create it with these lines, putting your provider's name and its address on your network in place of the example:

```bash
printf 'services:\n  backend:\n    extra_hosts:\n      - "auth.example.com:192.168.1.20"\n' > docker-compose.override.yml
```

If you already have one, open it in a text editor (`nano docker-compose.override.yml`) and add these two lines to its `backend:` section, lined up with the lines already under it:

```yaml
    extra_hosts:
      - "auth.example.com:192.168.1.20"
```

Then run `docker compose up -d`. It recreates the backend, and **Autopopulate** then finds the provider.

**Optional, advanced: two addresses.** Where the backend must reach the provider by another address than browsers do, such as a Docker service name on the same network, set the **Issuer URL** to the backend's address and, under **Endpoints**, the **Authorization endpoint** to the address browsers use. If a sign-in then fails and the log says `ID token: ERR_JWT_CLAIM_VALIDATION_FAILED: unexpected "iss" claim value`, the provider writes another issuer in its tokens: set **Token issuer** to it.

### A provider whose certificate your own authority signed (optional)

Skip this if the provider's certificate comes from a public authority such as Let's Encrypt. If you made the certificate yourself, or a certificate authority of your own signed it, the backend does not trust it until you give it that authority's certificate (for a certificate you made yourself with no authority, the certificate itself). Without it, **Autopopulate** says "That address did not answer with a discovery document. The server log says why.", and the log line `Could not read an OpenID Connect discovery document` ends with `(self-signed certificate in certificate chain)`, `(self-signed certificate; ...)` or `(unable to get local issuer certificate)`. A sign-in started anyway ends on "Your sign-in provider could not be used".

1. Copy the authority's certificate, a PEM file (text starting `-----BEGIN CERTIFICATE-----`), into the CozyVTT folder, and let the backend's user read it:

   ```bash
   cp /path/to/your-authority.pem ./provider-ca.pem
   chmod 644 provider-ca.pem
   ```

   Both print nothing.

2. Give it to the backend with `NODE_EXTRA_CA_CERTS`, the setting that adds an authority to the ones Node.js (the program the backend runs on) trusts. If `ls docker-compose.override.yml` says `No such file or directory`, create the file:

   ```bash
   printf 'services:\n  backend:\n    environment:\n      NODE_EXTRA_CA_CERTS: /certs/provider-ca.pem\n    volumes:\n      - ./provider-ca.pem:/certs/provider-ca.pem:ro\n' > docker-compose.override.yml
   ```

   If you already have one, add these lines to its `backend:` section instead, merging them into an `environment:` or `volumes:` list it already has:

   ```yaml
       environment:
         NODE_EXTRA_CA_CERTS: /certs/provider-ca.pem
       volumes:
         - ./provider-ca.pem:/certs/provider-ca.pem:ro
   ```

3. Apply it with `docker compose up -d`. The backend is recreated, and **Autopopulate** now reads the discovery document. The backend reads the file only when it starts, so after replacing the file run `docker compose restart backend`.

Without Docker, set `NODE_EXTRA_CA_CERTS=/path/to/your-authority.pem` in the environment the backend starts in (for pm2, in the shell before `pm2 start`). Setting it in `backend/.env` does nothing: Node.js reads it before the backend reads that file.

## Connect an account you already have

1. Sign in with your password and open **Profile**.
2. Under **Security**, find **Sign-in provider**, enter your password and press **Connect**.
3. Sign in at the provider. From then on it signs you in, and your password still works too.

This needs no email address, so it works with a provider that does not verify them. Everyone can do it for their own account, the administrator included.

## Who gets an account

Someone is recognised by the provider's own id for them, so a change of name or email at the provider changes nothing here. The first time:

- **Make accounts** gives a newcomer an account. It works while **Allow Public Registration** is off, so the provider can be the only way to get an account. With **Require Admin Approval** on, it waits for an administrator. The provider has to give an email address that no account here uses, and say it is verified (`email_verified: true`). For an address already in use the sign-in page says an account here already uses it; for none, or one not verified, that the provider did not give a verified email address.
- **Link existing accounts by email** lets someone into the account they already have. The provider must say the address is verified (`email_verified: true`); some providers do not unless you configure it, such as Authentik from 2025.10 on. With those, people connect their own accounts as above. While this is on, only an administrator can change an email address.

Turn it on only if people cannot give themselves someone else's address at the provider: whoever has an address there gets the account that has it here.

An account already connected to a provider at another issuer URL is linked again by its email, to the provider now set. That is how accounts carry over when you move the provider to a new address or replace it: keep **Link existing accounts by email** on for the first sign-ins after the change. Accounts with no verified address at the new provider connect again from **Profile**.

**A linked account loses its password, two-factor settings and API keys.** CozyVTT does not check addresses when people register, so without this someone could register with another person's address, wait for them to sign in through the provider, and still get in.

**An administrator's account is never linked by email.** Whoever the provider gave that address would run your instance. An administrator who signs in through the provider before connecting is told an account already uses their address; they connect theirs from **Profile** as above.

With both off, only people already connected can sign in through the provider.

**Skip the CozyVTT sign-in page** sends people directly to the provider. Add `?autoLaunch=0` to the sign-in page's address to open it anyway.

## Roles and permissions

You can leave this alone and choose administrators and permissions in CozyVTT. If your provider already sorts people into groups, open **Use groups from your provider**.

Set **Name of the groups list** to the provider's groups claim, usually `groups`, to take roles from it at every sign-in. At each sign-in the role from the groups replaces a role set by hand in **Users**. **Administrators' group** makes an administrator and **Users' group** (`user` when left empty) a user; someone in neither is refused. With **Administrators' group** empty, groups make nobody an administrator. If the provider needs a scope for the claim, give the scope the claim's name. Names match exactly, ignoring case, and Keycloak's `/cozy-admin` counts as `cozy-admin`. CozyVTT never takes the role from its last approved administrator.

Set **Name of the permissions list** to take account permissions from a claim holding an object such as `{ "apiKeys": true, "globalAssets": false, "templateEditor": false }`. A permission it leaves out stays as it is. Administrators do not need the claim; anyone else without it is refused.

## Without a password

An account the provider alone signs in has no password. Where CozyVTT asks for one, such as when making an API key, it asks the person to sign in again at the provider instead. That needs a provider that honours `max_age` and answers with `auth_time`. If yours does not, an administrator can give the account a password with the **Pwd** button beside it in **Users**, then **Generate Temporary Password** or **Send Reset Link**.

Two-factor authentication is still asked for after the provider. **Leave two-factor authentication to the provider** stops that, and lifts the rule that an administrator must set it up for administrators only the provider can sign in: their second factor is then the provider's alone. Turn it on only if the provider requires a second factor for everyone it signs in.

## Turning passwords off

**Password sign-in** can be turned off, for everyone, once you have signed in through the provider yourself with the current settings. The provider's settings then stay as they are until it is on again.

Only a change saved in the Admin Panel counts as a change of settings here. After changing an `OIDC_*` variable in `.env` and restarting, sign out and sign in again through the provider before you turn **Password sign-in** off, so you know the new values work: CozyVTT cannot tell they changed, and still offers to turn it off. For the same reason, change those variables only while password sign-in is on.

If the provider stops working, set `ALLOW_PASSWORD_AUTHENTICATION=true` in `.env` and run `docker compose up -d`. That lets in accounts that have a password, so keep one administrator who does. If none has, set `OIDC_ENABLED=false` too, and **Forgot password?** then emails a link to choose one. Passwords also work again by themselves if the provider's settings are incomplete, which includes a changed `SESSION_SECRET`: the stored client secret cannot be read without it.

Removing someone at the provider stops their next sign-in. It does not end a sign-in they already have, or stop an API key they made; delete the account for that.

## Signing out

**Sign Out** in CozyVTT ends the sign-in to CozyVTT only. The provider keeps its own, so the next press of the provider's button in that browser signs the same person in again without asking. On a shared computer, sign out at the provider as well.

## Settings in the environment

Every setting on the **Sign-in** panel has a variable, which you can set in `.env` and apply with `docker compose up -d`. One that is set overrides the Admin Panel, which shows the field as read-only; one left empty, as in [`.env.example`](../.env.example), counts as not set. A flag takes `true` or `false`.

| Variable | Setting in the Admin Panel | What it takes |
|---|---|---|
| `ALLOW_PASSWORD_AUTHENTICATION` | **Password sign-in** | `true` or `false`. `true` is the way back in if the provider stops working |
| `OIDC_ENABLED` | **OpenID Connect** | `true` or `false` |
| `OIDC_ISSUER_URL` | **Issuer URL** | The provider's issuer URL, under the [HTTPS rule](#the-providers-addresses-need-https) |
| `OIDC_CLIENT_ID` | **Client ID** | The client ID the provider gave |
| `OIDC_CLIENT_SECRET` | **Client secret** | The client secret. Set here, it is never stored in the database |
| `OIDC_BUTTON_TEXT` | **Button text** | What the button on the sign-in page says, up to 100 characters |
| `OIDC_TOKEN_ISSUER` | **Token issuer** | The `iss` in the provider's tokens, only when it differs from the issuer URL |
| `OIDC_AUTHORIZATION_ENDPOINT`, `OIDC_TOKEN_ENDPOINT`, `OIDC_USERINFO_ENDPOINT`, `OIDC_JWKS_URI` | **Authorization endpoint**, **Token endpoint**, **Userinfo endpoint**, **JWKS URI** | Each is read from the provider when not set; under the HTTPS rule |
| `OIDC_AUTO_REGISTER` | **Make accounts** | `true` or `false` |
| `OIDC_MATCH_BY` | **Link existing accounts by email** | `email` to link, `none` not to |
| `OIDC_SKIP_TWO_FACTOR` | **Leave two-factor authentication to the provider** | `true` or `false` |
| `OIDC_AUTO_LAUNCH` | **Skip the CozyVTT sign-in page** | `true` or `false` |
| `OIDC_GROUPS_CLAIM` | **Name of the groups list** | The claim holding someone's groups |
| `OIDC_ADMIN_GROUP` | **Administrators' group** | The group that makes an administrator; when unset, groups make none |
| `OIDC_USER_GROUP` | **Users' group** | The group that makes a user; `user` when unset |
| `OIDC_PERMISSIONS_CLAIM` | **Name of the permissions list** | The claim holding the permissions object |

A value that breaks a rule, such as an `http://` address the HTTPS rule refuses, is ignored, and the backend's log says "The environment variable OIDC_... is not valid and is ignored", with the reason. `NODE_EXTRA_CA_CERTS` is not one of these: see [A provider whose certificate your own authority signed](#a-provider-whose-certificate-your-own-authority-signed-optional).

## When a sign-in fails

The sign-in page says what to do, and the backend's log says why: `docker compose logs backend | grep -i openid`.

| What you see | Why, and what to do |
|---|---|
| Saving or **Autopopulate** says "must be an https:// address" | The address is plain `http://` and not on your own machine or network. See [The provider's addresses need HTTPS](#the-providers-addresses-need-https). |
| **Autopopulate** says the discovery document gives an endpoint "as an address this server cannot use: it must be an https:// address" | The provider names its own endpoints with `http://`. Set its public address to `https://` in the provider's settings, then press **Autopopulate** again. |
| **Autopopulate** says the discovery document gives an endpoint "as an address this server cannot use: it must be an http:// or https:// address" | The provider's discovery document names something that is not a web address for that endpoint. Check the provider's settings, or enter the endpoint by hand under **Endpoints**. |
| **Autopopulate** says "Autopopulate was pressed too many times. Try again in 15 minutes, or enter the endpoints by hand." | It can be pressed 20 times in 15 minutes. Wait, or fill in the fields under **Endpoints** yourself. |
| A field set in `.env` is not shown as read-only, and the log says "The environment variable OIDC_... is not valid and is ignored" | The value breaks a rule, such as the HTTPS rule above. The log line ends with the reason. Fix the value and run `docker compose up -d`. |
| **Autopopulate** says "That address did not answer with a discovery document", or the sign-in page says "Your sign-in provider could not be used", and the log shows `fetch failed` with `ECONNREFUSED`, `ENOTFOUND` or a certificate error | The backend cannot reach the provider, or does not trust its certificate. See [The provider needs one address that works for everyone](#the-provider-needs-one-address-that-works-for-everyone) and [A provider whose certificate your own authority signed](#a-provider-whose-certificate-your-own-authority-signed-optional). |
| The sign-in page says "Your sign-in provider could not be used", and the log says an endpoint "cannot be used: it must be ..." | An endpoint stored earlier, or read from the provider, is plain `http://` or not a web address at all. Change it to an `https://` address, or clear it so it is read from the provider again. |
