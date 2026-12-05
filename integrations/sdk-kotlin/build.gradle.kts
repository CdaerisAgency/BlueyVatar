plugins {
    kotlin("jvm") version "2.0.21"
    `maven-publish`
}

group = "com.blueyvatar"
version = "0.1.0"

repositories {
    mavenCentral()
}

dependencies {
    testImplementation(platform("org.junit:junit-bom:5.10.3"))
    testImplementation("org.junit.jupiter:junit-jupiter")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}

kotlin {
    jvmToolchain(17)
}

java {
    withSourcesJar()
}

tasks.test {
    useJUnitPlatform()
    // The tests read ../sdk-test-vectors.json, relative to this directory.
    workingDir = projectDir
}

publishing {
    publications {
        create<MavenPublication>("maven") {
            artifactId = "avatar"
            from(components["java"])
            pom {
                name.set("BlueyVatar avatar URL builder")
                description.set("Builds BlueyVatar avatar and profile URLs. No dependencies.")
                url.set("https://blueyvatar.com/docs")
                licenses {
                    license {
                        name.set("The Apache License, Version 2.0")
                        url.set("https://www.apache.org/licenses/LICENSE-2.0.txt")
                    }
                }
                scm {
                    url.set("https://github.com/CdaerisAgency/BlueyVatar")
                }
            }
        }
    }
}
