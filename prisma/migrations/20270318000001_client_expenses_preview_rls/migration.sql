-- Enable RLS on the preview database if the table creation was already applied.
ALTER TABLE "ClientExpense" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "IssuedClientStatement" ENABLE ROW LEVEL SECURITY;
