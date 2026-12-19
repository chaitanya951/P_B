export const en = {
  auth: {
    login: ['Welcome back', 'Sign in to manage your shop and print requests.', 'Sign in'],
    register: ['Create your account', 'Set up an owner account for your print shop.', 'Create account'],
    forgot: ['Forgot your password?', 'Enter the email address you use for your shop.', 'Send reset link'],
    reset: ['Set a new password', 'Choose a strong password for your owner account.', 'Update password']
  },
  requestStatus: {
    submitted: 'Submitted', viewed: 'Viewed', printing: 'Printing', ready: 'Ready for pickup',
    completed: 'Completed', rejected: 'Rejected', cancelled: 'Cancelled'
  },
  requestGroups: {
    incoming: ['Incoming Requests', 'Review newly submitted jobs.'],
    active: ['Active Requests', 'Manage jobs being printed or ready for pickup.'],
    completed: ['Completed Requests', 'View completed, rejected and cancelled jobs.']
  },
  documentPrivacy: 'Only this shop can access your documents. Files become eligible for deletion one hour after completion, rejection or cancellation, or 24 hours after submission, whichever comes first. They are removed when cleanup is run. Mobile number is optional.'
} as const;

