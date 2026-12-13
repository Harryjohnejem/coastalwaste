# Current database

`coastal_waste_monitoring_reporting_db.sql` is an export of the system database
from December 13, 2026 (MySQL 8.2).

Account passwords, camera passwords, login tokens and the admin's personal
e-mail address are not included, because this repository is public.

## Import

Importing replaces the tables of an existing database with the same name. Back
it up first.

1. Create an empty database named `coastal_waste_monitoring_reporting_db` and
   import the `.sql` file into it.
2. Set `ADMIN_PASSWORD` in `api/.env` to the admin password you want.
3. In `api/`, run:

   ```
   php artisan migrate
   php artisan db:seed --class=AdminUserSeeder
   ```

4. Sign in as `admin`, then enter the password of each camera again.

The saved photos (`api/storage/app/public`) are not in this repository.
Records show without their pictures until that folder is copied.
