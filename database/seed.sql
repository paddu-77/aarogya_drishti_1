-- SYNTHETIC demo data only. All demo passwords = Demo@123 (bcrypt hash below)
INSERT INTO users (full_name,email,password_hash,role,phc) VALUES
('Lakshmi Devi (ASHA)','worker@aarogya.demo','$HASH$','HEALTH_WORKER','PHC Kondapur'),
('Dr. Ravi Kumar','officer@aarogya.demo','$HASH$','MEDICAL_OFFICER','PHC Kondapur'),
('Dr. Anitha Rao','specialist@aarogya.demo','$HASH$','SPECIALIST','District Hospital'),
('Suresh Babu','navigator@aarogya.demo','$HASH$','NAVIGATOR','PHC Kondapur'),
('District Admin','admin@aarogya.demo','$HASH$','DISTRICT_ADMIN',NULL);

INSERT INTO patients (patient_code,full_name,age,gender,mobile,village,habitation,gram_panchayat,mandal,phc,medical_history,created_by) VALUES
('AD-2026-00001','Test Patient One',52,'MALE','9000000001','Kondapur','East Colony','Kondapur GP','Sangareddy','PHC Kondapur','Hypertension',1),
('AD-2026-00002','Test Patient Two',45,'FEMALE','9000000002','Rampur','Main Road','Rampur GP','Sangareddy','PHC Kondapur','None',1),
('AD-2026-00003','Test Patient Three',61,'MALE','9000000003','Gopalpur','Tanda','Gopalpur GP','Patancheru','PHC Gopalpur','Diabetes',1),
('AD-2026-00004','Test Patient Four',38,'FEMALE','9000000004','Kondapur','West Colony','Kondapur GP','Sangareddy','PHC Kondapur',NULL,1);

INSERT INTO consents (patient_id,consent_given,recorded_by) VALUES (1,true,1),(2,true,1),(3,true,1),(4,true,1);

INSERT INTO screenings (patient_id,health_worker_id,consent_id,status,screening_date) VALUES
(1,1,1,'SUBMITTED',NOW()-INTERVAL '2 days'),
(2,1,2,'REVIEWED',NOW()-INTERVAL '35 days'),
(3,1,3,'REFERRED',NOW()-INTERVAL '65 days'),
(4,1,4,'SUBMITTED',NOW()-INTERVAL '1 day');

INSERT INTO screening_habits (screening_id,habit,duration_years,frequency) VALUES
(1,'TOBACCO_CHEWING',10,'Daily'),(1,'ALCOHOL',5,'Weekly'),(3,'GUTKHA',20,'Daily'),(3,'REVERSE_SMOKING',15,'Daily');
INSERT INTO screening_symptoms (screening_id,symptom,duration_weeks) VALUES
(1,'WHITE_PATCHES',4),(3,'PERSISTENT_ULCER',6),(3,'RESTRICTED_OPENING',8);

INSERT INTO clinical_reviews (screening_id,medical_officer_id,decision,clinical_impression,observations,signed_name) VALUES
(2,2,'NO_AI_REVIEWED','NORMAL','No visible lesion on clinical exam','Dr. Ravi Kumar'),
(3,2,'NO_AI_REVIEWED','SUSPICIOUS','Non-healing ulcer on left buccal mucosa','Dr. Ravi Kumar');

INSERT INTO referrals (patient_id,screening_id,medical_officer_id,specialist_id,hospital_name,specialty,reason,priority,status) VALUES
(3,3,2,3,'District Hospital Sangareddy','Oral Medicine','Non-healing ulcer > 6 weeks','URGENT','ACCEPTED');

INSERT INTO appointments (referral_id,patient_id,specialist_id,hospital_name,appointment_date,appointment_time,mode,status) VALUES
(1,3,3,'District Hospital Sangareddy',CURRENT_DATE+3,'10:00','VIDEO','CONFIRMED');

INSERT INTO investigations (patient_id,referral_id,investigation_type,status) VALUES (3,1,'Incisional Biopsy','ADVISED');
INSERT INTO navigation_tasks (patient_id,referral_id,navigator_id,task_type,due_date,notes) VALUES
(3,1,4,'TRANSPORT',CURRENT_DATE+2,'Arrange 108 transport to district hospital'),
(3,1,4,'REMINDER',CURRENT_DATE+2,'Remind patient about video consultation');
