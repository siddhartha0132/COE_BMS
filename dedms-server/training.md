# What the assistant is taught

Owner: the Controller of Examinations, who decides what it says.

To teach something, add an entry below, let somebody else read it, accept it with `npm run training -- accept --by "Name"`
and restart the server. Until it is accepted the server uses the version before. `npm run training` shows what is changed.

- An entry is a line that starts with two # signs and a space, holding a question as people would ask it, and below it the answer.
- Keep an answer to a short paragraph. Write only what is official: the assistant repeats it as fact.
- Never put student names, USNs or marks here. Everyone who can use the assistant can be told what is in this file, and it is
  shared with the code. Student records come from the database and the scans, by themselves.

## What does a USN mean?
USN stands for University Seat Number. In 1BF24AI000, 1BF is the college, 24 is the year of admission (2024), AI is the department and 000 is the student's number. A B.E. takes four years, so this is the 2024-28 batch. An S before the department means M.Tech and a P means Ph.D.

## Which files can I upload?
PDF, JPG, PNG and TIFF files. Other files must be converted first.

## How many files can I upload at once?
One batch holds up to 2,000 files or 2 GB, as single files or a whole folder. Keep the Upload page open until the batch has been read and submitted.

## What does the cross-check do?
It compares what was read from the scan with the student register and the repository: the USN is in the register, the name, department and batch agree with it, a grade card or marks card names its semester, no copy is filed yet, and the scan was read with at least 88% confidence. It also notes when somebody entered something else than was read from the scan.

## What do I do with a file that fails the cross-check?
Open it under "To check" on the Upload page, compare it with the scan and correct the details. If they are right and a check still fails, choose "Mark for a second check", write why, and submit it. It then waits on the Approvals page with a mark. Someone with the permission "Accept documents that fail the cross-check" opens it, compares it with the scan and approves or rejects it.

## How do I approve or reject documents?
Open the Approvals page, open the document and compare it with its details, then choose Approve or Reject. Rejecting needs a reason, which the uploader sees. You need the approval permission.

## The portal says a document is already in the repository. How do I upload the newer one?
If it is a corrected or revaluation document, choose "It replaces the older one" and write the reason. Once it is approved everyone sees the new one, and the older one stays under Versions on its page.

## Why can I not approve my own upload?
Another person must approve it, unless own approvals are allowed under Settings, Security. A Super Administrator can approve their own upload by picking it, and the audit log records that as an override.

## What happens after a document is rejected?
The uploader sees the reason and can upload a corrected scan. A rejected document does not count as a copy, so it does not block the new one.

## Why can I not find a document I uploaded?
A new upload waits on the Approvals page and is found in Search by everyone who may see it once it is approved. An account limited to a department sees only that department's documents and college-wide ones.

## I forgot my password. What do I do?
Ask a Super Administrator to reset it. They give you a temporary password, and you choose a new one when you sign in.

## Why is my account locked?
Too many wrong passwords or codes were entered. By default five wrong ones lock it for 15 minutes; wait and try again, or ask a Super Administrator to reset your password.

## How do I add students to the register?
Open Masters, Student register, and import a CSV file with the USN, name and department of each student. Email, program and batch are optional. The page shows what will be added, changed or refused before anything is saved. Importing never removes a student, and "Take back the last import" undoes a wrong one.

## How do I add a new user?
A Super Administrator adds the person on the Users page. It shows a temporary password once, which the person must change at the first sign-in. Nobody can sign up by themselves.

## Can the portal read handwriting or Kannada?
The built-in reading handles printed English only. For handwritten or Kannada documents, type the details by hand on the Upload page.

## How do I take a backup?
A backup runs every day by itself. To take one now, open Settings and choose "Back up now". You need the storage permission. Keep copies of the key files dedms.key and dedms-backup.key apart from the backups, because nothing in them can be opened without the keys.
