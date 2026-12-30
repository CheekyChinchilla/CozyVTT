# Signing In Through an Identity Provider

CozyVTT can let people sign in through an OpenID Connect provider you already run, such as Authentik, Authelia or Keycloak, beside the email and password it always has or instead of it.

It starts off. First-run setup always makes the administrator with a password.

## Set it up

1. Make sure `APP_URL` (or `CORS_ORIGIN`) in `.env` is the address people open CozyVTT at.
2. In **Admin → Settings → Sign-in**, turn on **OpenID Connect**. The page shows the **Redirect URI**.
3. At your provider, make a confidential client for the authorization code flow with that redirect URI. Leave its client authentication at the provider's default: CozyVTT sends the client secret by HTTP Basic (`client_secret_basic`), unless the provider's discovery document lists only the request body (`client_secret_post`). It reads that list from the discovery document at the issuer URL even when every endpoint is filled in; a provider with no discovery document gets HTTP Basic, so allow that method there.
4. Back in CozyVTT, enter the **Issuer URL** and press **Autopopulate**, then enter the **Client ID** and **Client secret**. Autopopulate reads the provider's settings itself, so nobody needs to be signed in to the provider. It fills in the provider's addresses under **Endpoints**, opens that section, and says beside the button which fields it filled, or why it could not. Once saved they are used as they are, so press **Autopopulate** again if the provider's addresses change.
5. Save. The sign-in page now shows the button.

Saving asks for your password, since whoever chooses the provider decides who can sign in. An administrator with no password is sent to sign in again at the provider instead.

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
| **Autopopulate** works, but the provider's button on the sign-in page ends on a browser page saying the site cannot be reached | The address works for the backend but not for the browser, such as a Docker service name like `keycloak`. Use the public address. The same page shows when the provider is stopped: the button sends the browser straight to it. |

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

**Optional, advanced: two addresses.** Where the backend must reach the provider by another address than browsers do, such as a Docker service name on the same network, set the **Issuer URL** to the backend's address and, under **Endpoints**, type the **Authorization endpoint** as the address browsers use. **Autopopulate** fills in what the provider's discovery document names, so in this setup it helps only with a provider that knows its public address, as Keycloak does once its hostname is set: it then names the authorization endpoint and the issuer by the address browsers use, and Autopopulate fills in every endpoint and the **Token issuer** correctly. A provider that names everything by the address it was asked at gives the backend's address, which browsers cannot open: Autopopulate refuses it, or fills it in, and you type the **Authorization endpoint** yourself. The endpoints left empty are read from the provider at each sign-in. If a sign-in then fails and the log says `ID token: ERR_JWT_CLAIM_VALIDATION_FAILED: unexpected "iss" claim value`, the provider writes another issuer in its tokens: set **Token issuer** to it. CozyVTT remembers connected accounts under the issuer in the tokens, not under the **Issuer URL** field, so changing the token issuer counts as moving the provider (see [Moving the provider or replacing it](#moving-the-provider-or-replacing-it)).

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

Moving the provider to a new address or replacing it has its own steps: see [Moving the provider or replacing it](#moving-the-provider-or-replacing-it).

**A linked account loses its password, two-factor settings and API keys.** CozyVTT does not check addresses when people register, so without this someone could register with another person's address, wait for them to sign in through the provider, and still get in.

**An administrator's account is never linked by email.** Whoever the provider gave that address would run your instance. An administrator who signs in through the provider before connecting is told an account already uses their address; they connect theirs from **Profile** as above.

With both off, only people already connected can sign in through the provider.

**Skip the CozyVTT sign-in page** sends people directly to the provider from the front page of the site, from the sign-in page and from any page that needs a sign-in. After **Sign Out**, CozyVTT stops going to the provider by itself in that browser, in every tab and after a reload, until someone signs in again with the provider's button or a password. Add `?autoLaunch=0` to the sign-in page's address to open it anyway.

## Roles and permissions

You can leave this alone and choose administrators and permissions in CozyVTT. If your provider already sorts people into groups, open **Use groups from your provider**.

Open **Use groups from your provider (optional)** and set **Name of the groups list** to the provider's groups claim, usually `groups`, to take roles from it at every sign-in. The **Administrators' group** and **Users' group** boxes appear once it is filled in. At each sign-in the role from the groups replaces a role set by hand in **Users**. **Administrators' group** makes an administrator and **Users' group** (`user` when left empty) a user; someone in neither is refused. With **Administrators' group** empty, groups make nobody an administrator. If the provider needs a scope for the claim, give the scope the claim's name. CozyVTT asks for that scope only when the provider's discovery document lists it under `scopes_supported`, or lists no scopes at all, since some providers refuse a scope they do not know. If everyone is refused with "Your account at the sign-in provider is not in a group that may sign in here." (or "Your sign-in provider did not say what you may do here." for the permissions list below), the claim did not arrive: make the provider list the scope, or have it put the claim in the ID token or the userinfo answer without one. Keycloak sends no groups until you add a **Group Membership** mapper named for the claim to the client, and lists no scope for it, so CozyVTT asks for none. Names match exactly, ignoring case, and Keycloak's `/cozy-admin` counts as `cozy-admin`. CozyVTT never takes the role from its last approved administrator.

Set **Name of the permissions list** to take account permissions from a claim holding an object such as `{ "apiKeys": true, "globalAssets": false, "templateEditor": false }`. A permission it leaves out stays as it is. Administrators do not need the claim; anyone else without it is refused.

## Without a password

An account the provider alone signs in has no password. Where CozyVTT asks for one, such as when making an API key, it asks the person to sign in again at the provider instead. That needs a provider that honours `max_age` and answers with `auth_time`. If yours does not, an administrator can give the account a password with the **Pwd** button beside it in **Users**, then **Generate Temporary Password** or **Send Reset Link**.

While the provider is set up and **Link existing accounts by email** is on, nobody but an administrator can change their own email address, since the address decides which account the provider signs in. Their **Profile & Settings** page says "Your email address identifies you to the sign-in provider. Ask an administrator to change it." in place of **Change Email**. The Admin Panel has no control for changing someone else's address: an administrator does it through the API, with `PUT /api/users/:id` (see the [API Reference](API_REFERENCE.md)).

Two-factor authentication is still asked for after the provider. **Leave two-factor authentication to the provider** stops that, and lifts the rule that an administrator must set it up for administrators only the provider can sign in: their second factor is then the provider's alone. Turn it on only if the provider requires a second factor for everyone it signs in.

## Turning passwords off

**Password sign-in** can be turned off, for everyone, once you have signed in through the provider yourself with the current settings. Saving any change to the sign-in settings counts as new settings, so sign out and in through the provider once more after your last change; until then the box is greyed out and its hint says why. The provider's settings then stay as they are until it is on again.

Only a change saved in the Admin Panel counts as a change of settings here. After changing an `OIDC_*` variable in `.env` and restarting, sign out and sign in again through the provider before you turn **Password sign-in** off, so you know the new values work: CozyVTT cannot tell they changed, and still offers to turn it off. For the same reason, change those variables only while password sign-in is on.

If the provider stops working, set `ALLOW_PASSWORD_AUTHENTICATION=true` in `.env` and run `docker compose up -d`. That lets in accounts that have a password, so keep one administrator who does. If none has, set `OIDC_ENABLED=false` too, and **Forgot password?** then emails a link to choose one, as long as email is set up ([SMTP Setup](DEPLOYMENT.md#smtp-setup-optional)); the steps are under [If no administrator can sign in](#if-no-administrator-can-sign-in). Passwords also work again by themselves if the provider's settings are incomplete, which includes a changed `SESSION_SECRET`: the stored client secret cannot be read without it.

Removing someone at the provider stops their next sign-in. It does not end a sign-in they already have, or stop an API key they made; delete the account for that.

## Moving the provider or replacing it

CozyVTT remembers each connected account by the provider's id for the person and the issuer written in the provider's tokens: the **Token issuer** field when it is filled in, otherwise the `issuer` the discovery document names. Changing the **Issuer URL** keeps every connection as long as the tokens still carry the same issuer. A new provider, or the same one at an address that changes its issuer, starts with nobody connected, and this is what each account meets at its next sign-in through it:

| Account | What happens |
|---|---|
| Has a password | Signs in with the password and connects again from **Profile**. If it signs in through the new provider first while **Link existing accounts by email** is on, a user's account is linked by email instead, and loses its password, two-factor settings and API keys. |
| A user's account with no password | Linked again by email, only while **Link existing accounts by email** is on and the new provider says the address is verified. Otherwise it cannot sign in until an administrator gives it a password. |
| An administrator's account with no password | Cannot sign in. An administrator's account is never linked by email, and the **Sign-in provider** section of **Profile** shows only to an account that has a password. The sign-in page usually says an account here already uses the address, or that the provider is not connected to an account here. |

So give every administrator a password before the change:

1. Each administrator opens **Profile**. One who sees **Change Password** under **Security** has a password; one who does not has none.
2. For each administrator with no password, another administrator opens **Admin → Users**, presses **Pwd** beside them, then **Generate Temporary Password**, and gives them the password it shows. The button is greyed out on your own row. The administrator signs in with it on the sign-in page and is asked to choose their own. Having a password, they must also set up two-factor authentication if they have not (see [Without a password](#without-a-password)).
3. If you are the only administrator and have no password, first make a second administrator: press **Create User** in **Admin → Users**, then press the new account's role badge (**USER**) and confirm **Make administrator**. Have them sign in and do step 2 for you.
4. Make sure **Password sign-in** is on. CozyVTT refuses a change to the provider while it is off.
5. Change the provider's settings and save. Then sign in with your password, open **Profile**, and press **Connect a different account** under **Sign-in provider**. Tell everyone with a password to do the same.
6. Give each user whose account has no password, and who cannot sign in, a password the same way, so they can sign in and connect again.

### If no administrator can sign in

The symptom: every administrator's sign-in through the provider ends on one of the messages in the last row of the table above, and no administrator has a password. Another administrator who has a password can give you one (step 2 above). If there is none, the way back needs email to be set up ([SMTP Setup](DEPLOYMENT.md#smtp-setup-optional)), since a reset link is the only way CozyVTT gives such an account a password:

1. Turn the provider off in `.env`. First check whether the file already has the line:

   ```bash
   grep -n OIDC_ENABLED .env
   ```

   If it prints nothing, add it:

   ```bash
   echo 'OIDC_ENABLED=false' >> .env
   ```

   If it prints a line, open the file (`nano .env`) and change that line to `OIDC_ENABLED=false`.
2. Apply it with `docker compose up -d`. The backend is recreated, and the sign-in page shows the email and password fields with no provider button. While the provider is on, **Forgot password?** sends nothing to an account with no password, which is why it has to be off.
3. On the sign-in page press **Forgot password?**, enter your email address, and follow the emailed link to choose a password. Sign in with it. If it asks you to set up two-factor authentication first, do that.
4. Remove the `OIDC_ENABLED=false` line from `.env` (`nano .env`) and run `docker compose up -d` again, so the provider can be turned on from the Admin Panel.
5. Fix the provider's settings in **Admin → Settings → Sign-in**, then connect your account from **Profile**, as in step 5 above.

## Signing out

**Sign Out** in CozyVTT ends the sign-in to CozyVTT only. The provider keeps its own, so the next press of the provider's button in that browser signs the same person in again without asking. On a shared computer, sign out at the provider as well. With **Skip the CozyVTT sign-in page** on, a browser someone has signed out in shows CozyVTT's sign-in page, and waits for the button, until someone signs in there again.

## Settings in the environment

Every setting on the **Sign-in** panel has a variable, which you can set in `.env` and apply with `docker compose up -d`. One that is set overrides the Admin Panel, which shows the field as read-only. In [`.env.example`](../.env.example) they are commented out (the line starts with `#`); a commented-out line, or one left empty after the `=`, counts as not set. A flag takes `true` or `false`.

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
| **Autopopulate** says the discovery document gives an endpoint "as an address this server cannot use: it must be an https:// address" | The provider names its own endpoints with `http://`. Set its public address to `https://` in the provider's settings, then press **Autopopulate** again. If the backend reaches the provider by another address than browsers do, type the **Authorization endpoint** yourself instead, as [two addresses](#the-provider-needs-one-address-that-works-for-everyone) describes. |
| **Autopopulate** says the discovery document gives an endpoint "as an address this server cannot use: it must be an http:// or https:// address" | The provider's discovery document names something that is not a web address for that endpoint. Check the provider's settings, or enter the endpoint by hand under **Endpoints**. |
| **Autopopulate** says "Autopopulate was pressed too many times. Try again in 15 minutes, or enter the endpoints by hand." | It can be pressed 20 times in 15 minutes. Wait, or fill in the fields under **Endpoints** yourself. |
| A field set in `.env` is not shown as read-only, and the log says "The environment variable OIDC_... is not valid and is ignored" | The value breaks a rule, such as the HTTPS rule above. The log line ends with the reason. Fix the value and run `docker compose up -d`. |
| **Autopopulate** says "That address did not answer with a discovery document", or the sign-in page says "Your sign-in provider could not be used", and the log shows `fetch failed` with `ECONNREFUSED`, `ENOTFOUND`, `EAI_AGAIN` or a certificate error | The backend cannot reach the provider, or does not trust its certificate. See [The provider needs one address that works for everyone](#the-provider-needs-one-address-that-works-for-everyone) and [A provider whose certificate your own authority signed](#a-provider-whose-certificate-your-own-authority-signed-optional). |
| The sign-in page or **Profile** says "That sign-in could not be finished" | More than 10 minutes passed, it was started in another browser, or the account changed meanwhile: it got a new password or another role, or two-factor sign-in was turned on. Start again from the sign-in page, or press **Connect** again. |
| The sign-in page says "The instance is being restored from a backup" | An administrator restored CozyVTT from a backup while you were signing in. Wait a minute or two, then sign in again. |
| The sign-in page says "Your sign-in provider could not be used", and the log says `token endpoint: answered 401` with `invalid_client` or `unauthorized_client` | The provider refused the **Client ID** or the **Client secret**. Copy both again from the provider's client and save. |
| The provider's own page says the redirect address is not valid, such as Keycloak's "Invalid parameter: redirect_uri" | The client at the provider does not list the **Redirect URI** the sign-in panel shows. Copy it there exactly, with `http` or `https` and the port as shown. |
| Someone confirming a change, or pressing **Connect** in **Profile**, is told "Your sign-in provider did not confirm it was you", and the log says `Refused a confirmation through the OpenID Connect provider` | The line names the account (`userId`), whether it was a change being confirmed (`confirming`) or **Connect** (`connecting`), and the `reason`: `signed_in_earlier`, the provider used a sign-in from before the button was pressed (ask them to sign out at the provider and try again); `no_auth_time`, the provider does not say when they signed in, so it cannot confirm a change (see [Without a password](#without-a-password)); `other_provider_account`, they signed in at the provider as someone else; `other_session`, the browser was signed in to another account here by the time it came back. |
| The sign-in page says "Your sign-in provider could not be used", and the log says an endpoint "cannot be used: it must be ..." | An endpoint stored earlier, or read from the provider, is plain `http://` or not a web address at all. Change it to an `https://` address, or clear it so it is read from the provider again. |
