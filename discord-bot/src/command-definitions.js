import { projects } from './config.js';

const projectChoices = [
  { name: 'All projects', value: 'all' },
  ...Object.entries(projects).map(([id, config]) => ({ name: config.name, value: id })),
];

const targetOptions = [
  {
    name: 'user',
    description: 'Discord user to manage',
    type: 6,
    required: true,
  },
  {
    name: 'project',
    description: 'One project or all projects',
    type: 3,
    required: true,
    choices: projectChoices,
  },
];

const followProjectChoices = Object.entries(projects).map(([id, config]) => ({
  name: config.name,
  value: id,
}));

export const commands = [
  {
    name: 'xp',
    description: 'Show community seniority and activity XP',
    integration_types: [0],
    contexts: [0, 1],
    options: [
      {
        name: 'user',
        description: 'Member whose XP you want to view',
        type: 6,
        required: false,
      },
    ],
  },
  {
    name: 'release',
    description: 'Test the release notification system',
    integration_types: [0],
    contexts: [0],
    default_member_permissions: '32',
    options: [
      {
        name: 'project',
        description: 'Project ID',
        type: 3,
        required: true,
      },
      {
        name: 'version',
        description: 'Version string',
        type: 3,
        required: true,
      },
    ],
  },
  {
    name: 'follow',
    description: 'Get DM notifications when a project releases an update',
    integration_types: [0],
    contexts: [0, 1],
    options: [
      {
        name: 'project',
        description: 'Project to follow',
        type: 3,
        required: true,
        choices: followProjectChoices,
      },
    ],
  },
  {
    name: 'subs',
    description: 'Manage release notification subscriptions',
    integration_types: [0],
    contexts: [0],
    default_member_permissions: '0',
    options: [
      {
        name: 'list',
        description: 'List subscribed users and the projects they watch',
        type: 1,
      },
      {
        name: 'add',
        description: 'Subscribe a user to one project or all projects',
        type: 1,
        options: targetOptions,
      },
      {
        name: 'remove',
        description: 'Unsubscribe a user from one project or all projects',
        type: 1,
        options: targetOptions,
      },
      {
        name: 'test',
        description: 'Send a user the latest notification for one project or all projects',
        type: 1,
        options: targetOptions,
      },
    ],
  },
  {
    name: 'ticket',
    description: 'Create a support ticket',
    integration_types: [0],
    contexts: [0, 1],
  },
  {
    name: 'prunetickets',
    description: '[Admin] Delete all archived ticket channels',
    integration_types: [0],
    contexts: [0],
    default_member_permissions: '0',
  },
];

