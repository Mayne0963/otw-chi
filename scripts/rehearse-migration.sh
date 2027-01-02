#!/usr/bin/env bash
# Rehearses the newest migration on a throwaway local PostgreSQL with synthetic existing customers:
# back up, migrate, confirm nothing existing changed, roll back, then restore the backup.
# Usage: PGHOST=... PGPORT=... PGUSER=... scripts/rehearse-migration.sh
# It refuses any database host that is not a local socket or this computer.
set -euo pipefail
cd "$(dirname "$0")/.."
case "${PGHOST:-}" in /*|localhost|127.0.0.1) ;; *) echo "Set PGHOST to a local server."; exit 1;; esac
unset DATABASE_URL PGDATABASE PGSERVICE
db=otw_migration_rehearsal; dump=$(mktemp)
sql() { psql -X -q -v ON_ERROR_STOP=1 "$@"; }
cleanup() { sql -d postgres -c "drop database if exists $db" -c "drop database if exists ${db}_restored"; rm -f "$dump"; }
trap cleanup EXIT
cleanup; sql -d postgres -c "create database $db"
mapfile -t all < <(ls -d prisma/migrations/*/ | sort)
new=${all[-1]}
for dir in "${all[@]:0:${#all[@]}-1}"; do sql -d $db -f "$dir/migration.sql" >/dev/null 2>&1 || { echo "Failed at $dir"; exit 1; }; done

sql -d $db <<'SQL'
insert into "User"(id,email,"neonAuthId",role,"updatedAt") select 'u'||n,'person'||n||'@example.invalid','auth'||n,(case when n=1 then 'ADMIN' when n<8 then 'DRIVER' else 'CUSTOMER' end)::"Role",now() from generate_series(1,200) n;
insert into "MembershipPlan"(id,name,"monthlyServiceMiles","rolloverCapMiles","updatedAt") values ('p1','OTW BASIC',60,0,now()),('p2','OTW BLACK',600,200,now()),('p3','OTW BUSINESS CORE',500,0,now()) on conflict do nothing;
insert into "MembershipSubscription"(id,"userId","planId",status,"stripeCustomerId","stripeSubId") select 's'||n,'u'||n,(select id from "MembershipPlan" order by id offset n%2 limit 1),(case when n%5=0 then 'CANCELED' else 'ACTIVE' end)::"MembershipStatus",'cus'||n,'sub'||n from generate_series(20,120) n;
insert into "ServiceMilesWallet"(id,"userId","balanceMiles","rolloverBankMiles","updatedAt") select 'w'||n,'u'||n,n,n%40,now() from generate_series(20,120) n;
insert into "ServiceMilesLedger"(id,"walletId",amount,"transactionType","externalRef") select 'l'||n,'w'||n,60,'ADD_MONTHLY','old-invoice-'||n from generate_series(20,120) n;
insert into "OtwLead"(id,email,"interestType",metadata) select 'lead'||n,'person'||n||'@example.invalid','SERVICE_REQUEST',jsonb_build_object('websitePriceCents',998) from generate_series(8,90) n;
insert into "DriverProfile"(id,"userId") select 'd'||n,'u'||n from generate_series(2,7) n;
insert into "DriverComplianceReview"(id,"driverId",kind,"expiresAt","verifiedById") select 'c'||n,'d'||n,'LICENSE',now()+interval '90 days','u1' from generate_series(2,7) n;
SQL
tables=$(sql -d $db -At -c "select quote_ident(tablename) from pg_tables where schemaname='public' order by 1")
fingerprint() { while read -r t; do echo "$t $(sql -d "$1" -At -c "select count(*)||' '||coalesce(md5(string_agg(x::text,'|' order by x::text)),'') from $t x")"; done <<<"$tables"; }
before=$(fingerprint $db)
pg_dump -Fc -d $db -f "$dump"
sql -1 -d $db -f "$new/migration.sql"
[ "$before" = "$(fingerprint $db)" ] || { echo "Rows differ. Stop."; exit 1; }
echo "Migrated: every existing row is unchanged."
sql -1 -d $db -f "$new/rollback.sql"
[ "$before" = "$(fingerprint $db)" ] || { echo "Rows differ. Stop."; exit 1; }
echo "Rolled back: every existing row is unchanged."
sql -d postgres -c "create database ${db}_restored"
pg_restore -d ${db}_restored "$dump"
[ "$before" = "$(fingerprint ${db}_restored)" ] || { echo "Rows differ. Stop."; exit 1; }
echo "Backup restored: every row matches."
