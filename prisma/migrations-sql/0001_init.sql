-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "email" TEXT NOT NULL,
    "name" TEXT,
    "passwordHash" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'ADMIN',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "GridConfig" (
    "id" TEXT NOT NULL PRIMARY KEY DEFAULT 'singleton',
    "teachingDays" INTEGER NOT NULL DEFAULT 5,
    "periodsPerDay" INTEGER NOT NULL DEFAULT 8,
    "periodLabels" JSONB NOT NULL,
    "nonTeachingPeriods" JSONB NOT NULL DEFAULT '[]',
    "maxPeriodsPerDay" INTEGER,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "Subject" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "colorHex" TEXT NOT NULL DEFAULT '#64748b',
    "core" BOOLEAN NOT NULL DEFAULT false
);

-- CreateTable
CREATE TABLE "Teacher" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "shortName" TEXT,
    "email" TEXT NOT NULL,
    "maxPeriodsPerWeek" INTEGER NOT NULL DEFAULT 30,
    "active" BOOLEAN NOT NULL DEFAULT true
);

-- CreateTable
CREATE TABLE "TeacherClassSubject" (
    "teacherId" TEXT NOT NULL,
    "classGroupId" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,

    PRIMARY KEY ("teacherId", "classGroupId", "subjectId"),
    CONSTRAINT "TeacherClassSubject_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "Teacher" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "TeacherClassSubject_classGroupId_fkey" FOREIGN KEY ("classGroupId") REFERENCES "ClassGroup" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "TeacherClassSubject_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "Subject" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "TeacherSubject" (
    "teacherId" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,

    PRIMARY KEY ("teacherId", "subjectId"),
    CONSTRAINT "TeacherSubject_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "Teacher" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "TeacherSubject_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "Subject" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ClassGroup" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "gradeLevel" INTEGER NOT NULL,
    "classTeacherId" TEXT,
    "strength" INTEGER,
    "medium" TEXT,
    CONSTRAINT "ClassGroup_classTeacherId_fkey" FOREIGN KEY ("classTeacherId") REFERENCES "Teacher" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "TeacherClassGroup" (
    "teacherId" TEXT NOT NULL,
    "classGroupId" TEXT NOT NULL,

    PRIMARY KEY ("teacherId", "classGroupId"),
    CONSTRAINT "TeacherClassGroup_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "Teacher" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "TeacherClassGroup_classGroupId_fkey" FOREIGN KEY ("classGroupId") REFERENCES "ClassGroup" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Requirement" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "classGroupId" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "periodsPerWeek" INTEGER NOT NULL,
    CONSTRAINT "Requirement_classGroupId_fkey" FOREIGN KEY ("classGroupId") REFERENCES "ClassGroup" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Requirement_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "Subject" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Unavailability" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "teacherId" TEXT NOT NULL,
    "day" INTEGER NOT NULL,
    "period" INTEGER NOT NULL,
    "reason" TEXT,
    CONSTRAINT "Unavailability_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "Teacher" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "TimetableVersion" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "state" TEXT NOT NULL DEFAULT 'DRAFT',
    "label" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "publishedAt" DATETIME,
    "specialDayId" TEXT,
    CONSTRAINT "TimetableVersion_specialDayId_fkey" FOREIGN KEY ("specialDayId") REFERENCES "SpecialDay" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SpecialDay" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "date" DATETIME NOT NULL,
    "label" TEXT,
    "periodsPerDay" INTEGER NOT NULL DEFAULT 4,
    "periodLabels" JSONB NOT NULL,
    "nonTeachingPeriods" JSONB NOT NULL DEFAULT '[]',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "SpecialDayClassGroup" (
    "specialDayId" TEXT NOT NULL,
    "classGroupId" TEXT NOT NULL,

    PRIMARY KEY ("specialDayId", "classGroupId"),
    CONSTRAINT "SpecialDayClassGroup_specialDayId_fkey" FOREIGN KEY ("specialDayId") REFERENCES "SpecialDay" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "SpecialDayClassGroup_classGroupId_fkey" FOREIGN KEY ("classGroupId") REFERENCES "ClassGroup" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SpecialDayTeacher" (
    "specialDayId" TEXT NOT NULL,
    "teacherId" TEXT NOT NULL,

    PRIMARY KEY ("specialDayId", "teacherId"),
    CONSTRAINT "SpecialDayTeacher_specialDayId_fkey" FOREIGN KEY ("specialDayId") REFERENCES "SpecialDay" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "SpecialDayTeacher_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "Teacher" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Assignment" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "versionId" TEXT NOT NULL,
    "classGroupId" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "teacherId" TEXT NOT NULL,
    "day" INTEGER NOT NULL,
    "period" INTEGER NOT NULL,
    "locked" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "Assignment_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "TimetableVersion" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Assignment_classGroupId_fkey" FOREIGN KEY ("classGroupId") REFERENCES "ClassGroup" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Assignment_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "Subject" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Assignment_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "Teacher" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Absence" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "teacherId" TEXT NOT NULL,
    "date" DATETIME NOT NULL,
    "allDay" BOOLEAN NOT NULL DEFAULT true,
    "periods" JSONB NOT NULL DEFAULT '[]',
    "reason" TEXT,
    CONSTRAINT "Absence_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "Teacher" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Substitution" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "absenceId" TEXT NOT NULL,
    "assignmentId" TEXT NOT NULL,
    "substituteTeacherId" TEXT NOT NULL,
    "date" DATETIME NOT NULL,
    CONSTRAINT "Substitution_absenceId_fkey" FOREIGN KEY ("absenceId") REFERENCES "Absence" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Substitution_assignmentId_fkey" FOREIGN KEY ("assignmentId") REFERENCES "Assignment" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Substitution_substituteTeacherId_fkey" FOREIGN KEY ("substituteTeacherId") REFERENCES "Teacher" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "Subject_name_key" ON "Subject"("name");

-- CreateIndex
CREATE UNIQUE INDEX "Subject_code_key" ON "Subject"("code");

-- CreateIndex
CREATE UNIQUE INDEX "Teacher_email_key" ON "Teacher"("email");

-- CreateIndex
CREATE INDEX "Teacher_active_idx" ON "Teacher"("active");

-- CreateIndex
CREATE INDEX "TeacherClassSubject_classGroupId_subjectId_idx" ON "TeacherClassSubject"("classGroupId", "subjectId");

-- CreateIndex
CREATE UNIQUE INDEX "ClassGroup_name_key" ON "ClassGroup"("name");

-- CreateIndex
CREATE INDEX "ClassGroup_gradeLevel_idx" ON "ClassGroup"("gradeLevel");

-- CreateIndex
CREATE INDEX "ClassGroup_classTeacherId_idx" ON "ClassGroup"("classTeacherId");

-- CreateIndex
CREATE INDEX "TeacherClassGroup_classGroupId_idx" ON "TeacherClassGroup"("classGroupId");

-- CreateIndex
CREATE UNIQUE INDEX "Requirement_classGroupId_subjectId_key" ON "Requirement"("classGroupId", "subjectId");

-- CreateIndex
CREATE INDEX "Unavailability_teacherId_idx" ON "Unavailability"("teacherId");

-- CreateIndex
CREATE UNIQUE INDEX "Unavailability_teacherId_day_period_key" ON "Unavailability"("teacherId", "day", "period");

-- CreateIndex
CREATE INDEX "TimetableVersion_state_idx" ON "TimetableVersion"("state");

-- CreateIndex
CREATE INDEX "TimetableVersion_specialDayId_state_idx" ON "TimetableVersion"("specialDayId", "state");

-- CreateIndex
CREATE UNIQUE INDEX "SpecialDay_date_key" ON "SpecialDay"("date");

-- CreateIndex
CREATE INDEX "SpecialDay_date_idx" ON "SpecialDay"("date");

-- CreateIndex
CREATE INDEX "SpecialDayClassGroup_classGroupId_idx" ON "SpecialDayClassGroup"("classGroupId");

-- CreateIndex
CREATE INDEX "SpecialDayTeacher_teacherId_idx" ON "SpecialDayTeacher"("teacherId");

-- CreateIndex
CREATE INDEX "Assignment_versionId_teacherId_idx" ON "Assignment"("versionId", "teacherId");

-- CreateIndex
CREATE INDEX "Assignment_versionId_classGroupId_idx" ON "Assignment"("versionId", "classGroupId");

-- CreateIndex
CREATE UNIQUE INDEX "Assignment_versionId_classGroupId_day_period_key" ON "Assignment"("versionId", "classGroupId", "day", "period");

-- CreateIndex
CREATE UNIQUE INDEX "Assignment_versionId_teacherId_day_period_key" ON "Assignment"("versionId", "teacherId", "day", "period");

-- CreateIndex
CREATE INDEX "Absence_date_idx" ON "Absence"("date");

-- CreateIndex
CREATE UNIQUE INDEX "Absence_teacherId_date_key" ON "Absence"("teacherId", "date");

-- CreateIndex
CREATE INDEX "Substitution_substituteTeacherId_date_idx" ON "Substitution"("substituteTeacherId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "Substitution_assignmentId_date_key" ON "Substitution"("assignmentId", "date");

