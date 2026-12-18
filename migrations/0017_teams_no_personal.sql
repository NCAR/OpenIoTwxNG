-- Teams are no longer made for people automatically. A team that was made that way becomes an ordinary team:
-- it can be renamed or deleted, and its creator can leave it like anyone else.
update teams set personal = false where personal;
