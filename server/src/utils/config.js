// Single source of truth for roles, departments, statuses. The client reads it through GET /api/meta.
// Requirement categories (Campaign Creative, Daily Poster…) live in the database so the admin can add more.

export const ROLES = { director: 'Director', admin: 'Admin', coordinator: 'Coordinator', staff: 'Staff', vendor: 'External Vendor' };
// Directors (CEOs) have exactly the same powers as admins
export const ADMIN_ROLES = ['admin', 'director'];
export const MANAGER_ROLES = [...ADMIN_ROLES, 'coordinator'];
export const DEPARTMENTS = {
  marketing: { label: 'Marketing Team', raises: true, works: false },
   tech: { label: 'Tech/Dev Team', raises: true, works: false },
  production: { label: 'Production Department', raises: true, works: true },
  // Content Creator writes the copy/script first; Creative then designs from it.
  // Both "work" departments, so both can be given tasks on the same requirement.
  content: { label: 'Content Creator', raises: false, works: true },
  creative: { label: 'Creative Department', raises: false, works: true },
  // Business Development owns the client list (leads). raises:true lets them
  // raise requirements for their own clients too — set it to false if BD
  // should only manage clients and never raise work.
  business: { label: 'Business Development', raises: true, works: false },
};
export const WORK_DEPARTMENTS = Object.keys(DEPARTMENTS).filter((d) => DEPARTMENTS[d].works);

// Creative format (what is being made)
export const REQUIREMENT_TYPES = {
  poster: 'Poster', banner: 'Banner', logo: 'Logo', video: 'Video', reel: 'Reel / short video',
  social: 'Social media post', brochure: 'Brochure / flyer', photoshoot: 'Photoshoot', other: 'Other',
};

// Requirement categories seeded on first start (admin can add/rename/hide in Settings)
export const DEFAULT_CATEGORIES = [
  { key: 'campaign', label: 'Campaign Creative', hint: 'For product or brand campaigns' },
  { key: 'daily_poster', label: 'Daily Poster', hint: 'For daily social media or communication' },
  { key: 'printing', label: 'For Printing', hint: 'Posters, banners, brochures, etc.' },
  { key: 'outlet_handover', label: 'For Outlet Handover', hint: 'Materials for new/existing outlets' },
  { key: 'events', label: 'Event Creative', hint: 'For events, exhibitions, etc.' },
  { key: 'digital', label: 'Digital Assets', hint: 'Website, app, email, etc.' },
  { key: 'others', label: 'Others (Custom)', hint: 'Any other requirement' },
];

export const PRIORITIES = ['high', 'medium', 'low'];
export const PRIORITY_RANK = { high: 0, medium: 1, low: 2 };

// Requirement life cycle (flags: yellow ongoing · green fulfilled · orange update needed · blue completed)
export const REQUIREMENT_STATUS = {
  new: 'New',
  approved: 'Approved',
  assigned: 'Assigned',
  in_progress: 'In Progress',
  fulfilled: 'Fulfilled',
  update_needed: 'Update Needed',
  task_completed: 'Completed',
  cancelled: 'Cancelled',
};
export const REQUIREMENT_FLOW = ['new', 'approved', 'assigned', 'in_progress', 'fulfilled', 'update_needed', 'task_completed'];
export const OPEN_REQUIREMENT = ['new', 'approved', 'assigned', 'in_progress', 'update_needed'];
export const FULFILLED_REQUIREMENT = ['fulfilled'];

export const TASK_STATUS = {
  open: 'Not assigned',
  assigned: 'Assigned',
  in_progress: 'In progress',
  paused: 'Paused',
  completed: 'Fulfilled – awaiting review',
  closed: 'Closed',
  cancelled: 'Cancelled',
};
// Same statuses, as shown for outsourced projects
export const OUTSOURCE_STATUS = {
  open: 'Pending', assigned: 'Pending', in_progress: 'Ongoing', paused: 'Paused',
  completed: 'Fulfilled', closed: 'Closed', cancelled: 'Cancelled',
};
export const ACTIVE_TASK = ['open', 'assigned', 'in_progress', 'paused'];

export const PERFORMANCE = { high: 'High Performing', medium: 'Medium', low: 'Low Performing', rejected: 'Rejected' };

// How warm a lead is, set by Business Development
export const CLIENT_TAGS = {
  hot: { label: 'Hot', hint: 'Ready to buy — follow up now' },
  warm: { label: 'Warm', hint: 'Interested, needs nurturing' },
  cold: { label: 'Cold', hint: 'Early stage or gone quiet' },
};
export const CLIENT_TAG_RANK = { hot: 0, warm: 1, cold: 2 };

/*
 * Where a Business Development record sits in the pipeline.
 * A record starts life as a lead (LED-0001) and becomes a client (CLT-0001)
 * on conversion. One collection, one _id — so the meetings, notes and history
 * a lead built up carry straight over to the client it becomes.
 */
export const CLIENT_STAGES = {
  lead: { label: 'Lead', hint: 'A prospect BD is still working on' },
  client: { label: 'Client', hint: 'Converted — work can be raised for them' },
  lost: { label: 'Lost', hint: 'Did not convert' },
};

// Client meetings, run by Business Development
export const MEETING_STATUS = {
  scheduled: 'Scheduled',
  completed: 'Completed',
  cancelled: 'Cancelled',
};
export const MEETING_MODES = {
  in_person: { label: 'In person', hint: 'At their office or ours' },
  call: { label: 'Phone call', hint: 'A call, no video' },
  online: { label: 'Online', hint: 'Meet, Zoom, Teams — paste the link' },
};