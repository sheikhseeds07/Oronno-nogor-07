-- Store only a one-way verifier; the matching high-entropy secret lives in Cloudflare Worker Secrets.
insert into public.system_job_secrets (name, secret)
values ('landing_purchase_dispatch', 'sha256:31d711ebe6a621b13cfe86a41dbc565cf5e51963e042e71a6067d45b0678cf6c')
on conflict (name) do update set secret = excluded.secret;
