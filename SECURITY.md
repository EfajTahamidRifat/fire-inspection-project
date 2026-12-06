# Security

This software stores customer details, building access notes and inspection photos, so security
reports are taken seriously.

## Reporting a vulnerability

Please **don't open a public issue**. Email **efajtahamid@gmail.com** with:

- what the problem is and where (file, endpoint or screen)
- steps to reproduce it
- what an attacker could do with it

You'll get a reply within 3 working days. Once a fix is released, you'll be credited in the
release notes unless you'd rather not be.

## Supported versions

Only the latest version on the `main` branch gets security fixes.

## Running it safely

- Use a fresh server per company, never the demo data, and strong random secrets in `.env`
  (`openssl rand -hex 32`). The secrets in `.env.example` are blank on purpose.
- Change or remove the demo logins (`demo-password-1`) before real use.
- Keep the server updated, and allow only ports 22, 80 and 443 through the firewall.
- Inspection photos are sent to the AI provider you configure. Choose one whose data handling
  suits your customers.
