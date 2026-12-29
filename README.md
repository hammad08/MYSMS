# School Rabta

An Android app and server for running a school: students, attendance with QR cards, exams in three terms, a daily diary, and messages to parents on WhatsApp. The app is in English and Urdu.

- [Set up your school](#set-up-your-school): the first steps in the app, for the school's admin
- [A test server without commands](docs/deploy/render.md), and [the owner login, which adds schools](docs/deploy/render.md#the-owner-login-and-more-schools)
- [The server for a real school](docs/deploy/README.md), [releasing the Android app](docs/deploy/android-release.md), [setting up WhatsApp with Meta](docs/meta/pilot-checklist.md)
- For developers: [state of the project](docs/STATUS.md), [architecture](ARCHITECTURE-v2.md)

## Set up your school

You need the app and an **admin** login. Do the steps in this order, because each one uses the one before. Until the first students are added, Home shows them as a list with **Start** at the next step.

![Set up your school, school years, classes, subjects, adding a teacher, and adding students from Excel](docs/images/set-up-your-school.png)

1. **School year.** Open **School year**, tap **Add a school year** and choose when it starts and ends. It must say **Current**; if it does not, tap **Make current**.
2. **Classes.** Open **Classes** and tap **Add a class**. It starts with section A; tap **+** for more sections.
3. **Subjects.** Open **Subjects** (later: **Classes**, then **Subjects of each class**) and add each subject once with **Add a new subject**. Then choose each class at the top, tick what it studies and tap **Save subjects**.
4. **Teachers.** Open **Teachers** on Home and add each one:
   - **Login:** name, email and a password of at least 10 characters. Tell the teacher both; the app does not send them.
   - **May send to parents:** results, daily diary and notices, each with its own switch. All three start off, and you can change them at any time.
   - **Classes:** open the teacher, tap **Give a class**, and choose all subjects or only one. Teachers see only the classes given to them.
5. **Students.** Open **Students**, tap **Add students**, then **Add many students at once**. Only admins see it.
   - Tap **Download sample file**. It already lists your classes, so do step 2 first.
   - Fill in one student in each row. Leave the admission number empty for new students.
   - Write **Yes** under WhatsApp Permission only if the parent has agreed. Without it, nothing is sent to them.
   - Tap **Choose your file**. The app shows what is wrong, row by row, before anybody is added.

   A few students can also be added with **Add one student**, in the same place.

Before the first school day, also look at these in **Settings**:

- **Attendance times:** after which time a student is late, and the weekly days off
- **Pass mark and grades**
- **Admission numbers:** how new numbers look
- **School name and language:** shown on report cards and in messages to parents

Then print the QR cards: under **Students**, open a student and their QR card, and tap **Print all cards of** that class. After that, attendance can start.

> **Testing?** Use made-up students and parents. The free test server is not meant for real children's data.
