/* Starter email templates. Loading one copies its subject and body into the campaign,
   where they can be edited freely; the templates themselves never change.
   Wording is deliberately general: no dates, fees, placement promises,
   or claims that places are limited or reserved. */

export const TEMPLATES = [
  {
    id: 'programme-introduction',
    name: 'Programme introduction',
    description: 'Introduce Azisly programmes to Candidates for the first time.',
    subject: '{{Name}}, an introduction to Azisly for {{Course}} students',
    bodyHtml:
      '<p>Hi {{Name}},</p>' +
      '<p>We are reaching out to {{Course}} students graduating in {{Passing Year}}. At Azisly, we run industry-focused programmes that help students turn what they learn at {{College}} into skills employers look for.</p>' +
      '<p>In our programmes you will:</p>' +
      '<ul><li>work on practical, real-world projects</li><li>learn from mentors who work in the industry</li><li>build a portfolio you can show recruiters</li></ul>' +
      '<p>If this sounds useful, reply to this email and we will share the details.</p>' +
      '<p>Best regards,<br>The Azisly Team</p>' +
      '<p><i>You are receiving this email because you are part of the Azisly Candidate network. If you would rather not hear from us, reply with "unsubscribe".</i></p>',
  },
  {
    id: 'career-opportunity',
    name: 'Career opportunity',
    description: 'Share hiring opportunities with a specific Course and batch.',
    subject: 'Career opportunities for {{Passing Year}} {{Course}} graduates',
    bodyHtml:
      '<p>Hi {{Name}},</p>' +
      '<p>Companies we work with are looking for {{Course}} graduates from the {{Passing Year}} batch, and we think your profile could be a good fit.</p>' +
      '<p>Through Azisly you can get:</p>' +
      '<ul><li>a review of your resume</li><li>mock interviews with feedback</li><li>introductions to hiring partners</li></ul>' +
      '<p>To be considered, reply to this email with your latest resume. Please mention {{College}} and your area of interest.</p>' +
      '<p>Best regards,<br>The Azisly Careers Team</p>' +
      '<p><i>You are receiving this email because you are part of the Azisly Candidate network. If you would rather not hear from us, reply with "unsubscribe".</i></p>',
  },
  {
    id: 'programme-invitation',
    name: 'Programme invitation',
    description: 'Invite Candidates to join an upcoming programme.',
    subject: '{{Name}}, you are invited to join an Azisly programme',
    bodyHtml:
      '<p>Hi {{Name}},</p>' +
      '<p>We would like to invite you to an upcoming Azisly programme for {{Course}} students of the {{Passing Year}} batch.</p>' +
      '<p>We are inviting students from {{College}} to take part. The programme is designed to fit alongside your studies.</p>' +
      '<p><b>Reply YES to this email</b> if you are interested, and we will send you the schedule and next steps.</p>' +
      '<p>We look forward to hearing from you.</p>' +
      '<p>Best regards,<br>The Azisly Team</p>' +
      '<p><i>You are receiving this email because you are part of the Azisly Candidate network. If you would rather not hear from us, reply with "unsubscribe".</i></p>',
  },
];

export const templateById = id => TEMPLATES.find(t => t.id === id) || null;
