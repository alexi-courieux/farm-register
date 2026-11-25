# Security policy

Farm Register stores farm registers, including veterinary treatment and medicine records, and personal data about farmers. We take reports seriously and are grateful to anyone who helps keep this data safe.

## Supported versions

The project is in pre-release development. Security fixes go to the `main` branch only. Once versions are published, this section will list which releases receive fixes.

## Reporting a vulnerability

**Please don't open a public issue, discussion or pull request for a security problem.**

Report it privately, by either:

- **GitHub private vulnerability reporting:** the "Report a vulnerability" button on the repository's *Security* tab (preferred), or
- **Email:** contact@alexicourieux.com, with "SECURITY" in the subject.

Please include:

- what the issue is, and which component it affects (app, server, self-hosting setup, a built-in module, ...);
- the version or commit;
- steps to reproduce, or a proof of concept;
- the impact as you understand it (for example "a member of one farm can read another farm's treatment records").

## What to expect

This is a small, volunteer-maintained project. We aim to:

- acknowledge your report within **7 days**;
- give a first assessment within **14 days**;
- release a fix and publish an advisory within **90 days**, sooner for critical issues. We'll coordinate the disclosure date with you.

With your permission, we'll credit you in the advisory.

## Scope

In scope:

- the app (web, Android, iOS) and the code in this repository;
- the server, sync API and authentication, once they exist;
- the official Docker images and self-hosting configuration (insecure defaults count);
- built-in modules (`core`, `cattle`, `goat`, `fr`, `dairy`, ...) and the plugin sandbox, once it exists.

Issues of particular interest: one farm's data reachable by another (tenant isolation), events that can be forged or altered after the fact, authentication bypass, a plugin escaping its sandbox or permissions, and leaks of health or personal data.

Out of scope:

- third-party plugins: please report those to their authors (but a plugin escaping the sandbox **is** in scope);
- vulnerabilities in a self-hosted instance caused only by its own configuration, if our documentation advises against it;
- reports from automated scanners with no demonstrated impact, missing best-practice headers on their own, and social engineering.

## Good-faith research

We won't pursue legal action for research that follows this policy, avoids harming users and their data, and gives us reasonable time to fix the issue before disclosure. **Test only against your own installation.** Never access, modify or keep other people's farm data, including on the hosted service once it exists.
