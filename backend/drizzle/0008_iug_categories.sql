-- Faculties of the Islamic University of Gaza (iugaza.edu.ps/bachelors) as the standard teacher categories,
-- added to every institution that already exists. Existing categories with the same slug are left alone.
INSERT INTO "categories" ("institution_id", "name", "slug")
SELECT i."id", c."name", c."slug"
FROM "institutions" i
CROSS JOIN (VALUES
  ('medicine', 'Medicine (كلية الطب)'),
  ('engineering', 'Engineering (كلية الهندسة)'),
  ('information-technology', 'Information Technology (كلية تكنولوجيا المعلومات)'),
  ('nursing', 'Nursing (كلية التمريض)'),
  ('health-sciences', 'Health Sciences (كلية العلوم الصحية)'),
  ('usul-al-din', 'Usul al-Din (كلية أصول الدين)'),
  ('arts', 'Arts (كلية الآداب)'),
  ('education', 'Education (كلية التربية)'),
  ('science', 'Science (كلية العلوم)'),
  ('sharia-and-law', 'Sharia and Law (كلية الشريعة والقانون)'),
  ('economics-and-administrative-sciences', 'Economics and Administrative Sciences (كلية الاقتصاد والعلوم الإدارية)'),
  ('educational-qualification', 'Educational Qualification (التأهيل التربوي)')
) AS c("slug", "name")
ON CONFLICT ("institution_id", "slug") DO NOTHING;
