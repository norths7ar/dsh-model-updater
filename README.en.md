# Model Updater

[简体中文](README.md)

Is a new model from your provider missing from DSH? Fetch the provider's model list, compare it with your local configuration, and apply the changes you want.

> **Maintenance mode** · This plugin currently targets DSH `0.3.0-rc.1`. I will no longer actively track upstream releases or guarantee compatibility with future versions. Issues and pull requests are welcome. I will consider fixes and improvements based on demand and my availability.

![Model Updater interface](assets/models.png)

## Installation and use

In DSH, open **Plugins → Add plugin** and enter the GitHub URL:

```text
https://github.com/norths7ar/dsh-model-updater
```

Once enabled, open **Model updater** from the sidebar, and select a provider.

### Fetch models

Click **Fetch models** to compare the provider's model list with your local configuration. Check the models you want to keep or add, edit their parameters as needed, then click **Save** to review and confirm your changes.

- Existing parameters are kept by default. When the provider returns different values, you can apply them individually. Use **Unsaved** to find models you have changed.
- **Not returned** means the provider did not list the model this time. It may still work. After a complete fetch, the plugin unchecks these models by default. Check any you want to keep before saving.
- Specialized models for speech, image generation, embeddings, and similar tasks are marked **Not supported**.

Saving with all models unchecked asks you to confirm restoring the built-in models. This clears the custom model list and model overrides; it does not disable the provider.

### Check offline

Click **Check offline** to look for conflicts between your local configuration and the model list built into DSH. This check needs no API key and does not contact the provider, so it cannot tell whether a model is online or your account has access to it.

**Invalid configuration** means DSH cannot use the model with your current settings. The plugin unchecks these entries by default. Click **Save** and review the list of removals before confirming. To keep your current configuration, discard the changes.

Offline checks only let you remove invalid entries. If you use the built-in model list and have only customized individual model parameters, the plugin clears just the overrides for invalid models.

## Compatibility

| Plugin version | DSH Desktop version    |
| -------------- | ---------------------- |
| 0.2.1          | 0.3.0-rc.1             |
| 0.2.0          | 0.3.0-rc.1             |
| 0.1.0          | 0.2.2-rc.3, 0.2.2-rc.5 |

Which parameters this plugin can update depends entirely on what the provider returns. For example, MiMo's model endpoint returns model IDs but no context windows or output limits, so users need to enter those values manually.

Queries use the API key already configured in DSH and only fetch model lists, without calling inference endpoints. OpenCode Zen returns the model list for your account.

## Plugin limitations

Aggregators such as OpenCode Zen serve different models through different protocols. DSH needs to know which protocol each model uses to send requests correctly. These mappings are currently maintained in its **built-in** model table.

The plugin may find a new model in the provider's list before DSH's built-in table includes it. We encountered this with Gemini 4 Hydrogen: the model appeared in the list, but DSH lacked the protocol mapping needed to call it. DSH's current configuration interface does not let users **specify a protocol for an individual model**, so the plugin cannot fill this gap.

The author resolved this locally by modifying DSH's internal model table. However, application updates overwrite those changes, and modifying application files may have other effects, so the plugin does not modify these files on the user's behalf.

In the longer term, resolving this requires DSH to support model-level protocol configuration and allow its model table to be updated independently of application releases.

## Development

Edit the TypeScript sources in `src/`. Run `npm run build` and commit the generated JavaScript in `dist/` so DSH can install directly from Git.

```sh
npm ci
npm run check
npm pack --dry-run
```

`check` runs strict type checking, compilation, linting, formatting checks, and offline tests.

## License

[MIT + NO CLAUDE (MITNC-1.0)](LICENSE)
