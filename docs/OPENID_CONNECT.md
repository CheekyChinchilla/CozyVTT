# Signing In Through an Identity Provider

CozyVTT can let people sign in through an OpenID Connect provider you already run, such as Authentik, Authelia or Keycloak, beside the email and password it always has or instead of it.

It starts off. First-run setup always makes the administrator with a password.

## Set it up

1. Make sure `APP_URL` (or `CORS_ORIGIN`) in `.env` is the address people open CozyVTT at.
2. In **Admin → Settings → Sign-in**, turn on **OpenID Connect**. The page shows the **Redirect URI**.
3. At your provider, make a confidential client for the authorization code flow with that redirect URI. Leave its client authentication at the provider's default: CozyVTT sends the client secret by HTTP Basic (`client_secret_basic`), unless the provider's discovery document lists only the request body (`client_secret_post`). If you enter every endpoint by hand, CozyVTT uses HTTP Basic, so allow that method at the provider.
4. Back in CozyVTT, enter the **Issuer URL** and press **Autopopulate**, then enter the **Client ID** and **Client secret**.
5. Save. The sign-in page now shows the button.

Saving asks for your password, since whoever chooses the provider decides who can sign in.

### The provider's addresses need HTTPS

Over plain `http://`, passwords typed at the provider and the client secret cross the network readable. So CozyVTT accepts an `http://` address for the provider only where the traffic stays on your own machine or network:

| Address | Plain `http://` allowed |
|---|---|
| Issuer URL, token, userinfo and JWKS endpoints (CozyVTT's server opens these) | When the host is this machine (`localhost`, `127.0.0.1`), a private network address (`10.x.x.x`, `172.16.x.x` to `172.31.x.x`, `192.168.x.x`), or a name with no dot in it, such as a Docker service called `keycloak` |
| Authorization endpoint (each person's browser opens this) | Only `localhost` or `127.0.0.1` |

Everything else must start with `https://`. If saving or **Autopopulate** says an address "must be an https:// address", put the provider behind HTTPS (a reverse proxy with a certificate), or point CozyVTT at it by its Docker service name on the same network. The same rule applies to the `OIDC_*` variables in `.env`: one that breaks it is ignored, and the backend's log says which.

## Connect an account you already have

1. Sign in with your password and open **Profile**.
2. Under **Security**, find **Sign-in provider**, enter your password and press **Connect**.
3. Sign in at the provider. From then on it signs you in, and your password still works too.

This needs no email address, so it works with a provider that does not verify them. Everyone can do it for their own account, the administrator included.

## Who gets an account

Someone is recognised by the provider's own id for them, so a change of name or email at the provider changes nothing here. The first time:

- **Make accounts** gives a newcomer an account. With **Require Admin Approval** on, it waits for an administrator. The provider has to give an email address that no account here uses, and say it is verified (`email_verified: true`); otherwise the sign-in page says the provider did not give a verified email address.
- **Link existing accounts by email** lets someone into the account they already have. The provider must say the address is verified (`email_verified: true`); some providers do not unless you configure it, such as Authentik from 2025.10 on. With those, people connect their own accounts as above. While this is on, only an administrator can change an email address.

Turn it on only if people cannot give themselves someone else's address at the provider: whoever has an address there gets the account that has it here.

**A linked account loses its password, two-factor settings and API keys.** CozyVTT does not check addresses when people register, so without this someone could register with another person's address, wait for them to sign in through the provider, and still get in.

**An administrator's account is never linked by email.** Whoever the provider gave that address would run your instance. An administrator who signs in through the provider before connecting is told an account already uses their address; they connect theirs from **Profile** as above.

With both off, only people already connected can sign in through the provider.

**Skip the CozyVTT sign-in page** sends people directly to the provider. Add `?autoLaunch=0` to the sign-in page's address to open it anyway.

## Roles and permissions

You can leave this alone and choose administrators and permissions in CozyVTT. If your provider already sorts people into groups, open **Use groups from your provider**.

Set **Name of the groups list** to the provider's groups claim, usually `groups`, to take roles from it at every sign-in. **Administrators' group** makes an administrator and **Users' group** (`user` when left empty) a user; someone in neither is refused. With **Administrators' group** empty, groups make nobody an administrator. If the provider needs a scope for the claim, give the scope the claim's name. Names match exactly, ignoring case, and Keycloak's `/cozy-admin` counts as `cozy-admin`. CozyVTT never takes the role from its only administrator.

Set **Name of the permissions list** to take account permissions from a claim holding an object such as `{ "apiKeys": true, "globalAssets": false, "templateEditor": false }`. A permission it leaves out stays as it is. Administrators do not need the claim; anyone else without it is refused.

## Without a password

An account the provider alone signs in has no password. Where CozyVTT asks for one, such as when making an API key, it asks the person to sign in again at the provider instead. That needs a provider that honours `max_age` and answers with `auth_time`. If yours does not, an administrator can give the account a password with **Reset Password** in **Users**.

Two-factor authentication is still asked for after the provider. **Leave two-factor authentication to the provider** stops that, and lifts the rule that an administrator must set it up for administrators only the provider can sign in.

## Turning passwords off

**Password sign-in** can be turned off, for everyone, once you have signed in through the provider yourself with the current settings. The provider's settings then stay as they are until it is on again.

If the provider stops working, set `ALLOW_PASSWORD_AUTHENTICATION=true` in `.env` and run `docker compose up -d`. That lets in accounts that have a password, so keep one administrator who does. If none has, set `OIDC_ENABLED=false` too, and **Forgot password?** then emails a link to choose one. Passwords also work again by themselves if the provider's settings are incomplete, which includes a changed `SESSION_SECRET`: the stored client secret cannot be read without it.

Removing someone at the provider stops their next sign-in. It does not end a sign-in they already have, or stop an API key they made; delete the account for that.

## Settings in the environment

Every setting has a variable, listed in [`.env.example`](../.env.example) and [described here](DEVELOPMENT.md#backend-backendenv). One that is set overrides the Admin Panel, which shows the field as read-only. `OIDC_CLIENT_SECRET` keeps the secret out of the database.

## When a sign-in fails

The sign-in page says what to do, and the backend's log says why: `docker compose logs backend | grep -i openid`.

| What you see | Why, and what to do |
|---|---|
| Saving or **Autopopulate** says "must be an https:// address" | The address is plain `http://` and not on your own machine or network. See [The provider's addresses need HTTPS](#the-providers-addresses-need-https). |
| **Autopopulate** says the discovery document gives an endpoint "as an address this server cannot use: it must be an https:// address" | The provider names its own endpoints with `http://`. Set its public address to `https://` in the provider's settings, then press **Autopopulate** again. |
| **Autopopulate** says the discovery document gives an endpoint "as an address this server cannot use: it must be an http:// or https:// address" | The provider's discovery document names something that is not a web address for that endpoint. Check the provider's settings, or enter the endpoint by hand under **Endpoints**. |
| A field set in `.env` is not shown as read-only, and the log says "The environment variable OIDC_... is not valid and is ignored" | The value breaks a rule, such as the HTTPS rule above. The log line ends with the reason. Fix the value and run `docker compose up -d`. |
| The sign-in page says "Your sign-in provider could not be used", and the log says an endpoint "cannot be used: it must be ..." | An endpoint stored earlier, or read from the provider, is plain `http://` or not a web address at all. Change it to an `https://` address, or clear it so it is read from the provider again. |
