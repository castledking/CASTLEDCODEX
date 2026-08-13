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

export const commands = [
  {
    name: 'release',
    description: 'Test the release notification system',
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
    name: 'subs',
    description: 'Manage release notification subscriptions',
    dm_permission: false,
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
];

