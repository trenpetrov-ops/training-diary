# Firebase production deployment

Firebase server resources are deployed separately from the unsigned IPA build.
The workflow `.github/workflows/deploy-firebase.yml` first repeats all automated
checks and then waits for approval in the GitHub Environment named `production`.

Configure the repository once:

1. Create the GitHub Environment `production` and enable required reviewers.
2. Add the environment variable `FIREBASE_PROJECT_ID`.
3. Configure Google Workload Identity Federation for this GitHub repository.
4. Add `GCP_WORKLOAD_IDENTITY_PROVIDER` and `GCP_FIREBASE_SERVICE_ACCOUNT` as
   environment secrets.
5. Grant the deployment service account only the Firebase, Firestore, Storage,
   Cloud Functions, Cloud Build and Service Account User permissions required
   by `firebase deploy`.
6. Store runtime API keys with Firebase Functions secrets. Do not place them in
   GitHub variables or application source.

Run `Deploy Firebase production` manually only after the iOS build workflow for
the same commit is green. The protected deployment publishes Firestore Rules,
Firestore indexes, Storage Rules and Cloud Functions from that exact commit.
