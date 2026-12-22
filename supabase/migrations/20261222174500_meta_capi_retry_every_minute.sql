-- Poll Meta's asynchronous Purchase delivery result every minute.
select cron.alter_job(17, schedule := '* * * * *');